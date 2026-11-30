import type { SupabaseClient } from "@supabase/supabase-js";
import { toDatabaseError } from "./database.js";
import { forTenant } from "./tenant-db.js";

/**
 * Where a company's mailbox stands.
 *
 * - `connected`: mail can be read.
 * - `reconnect_needed`: Google says the mailbox secret has ended. Somebody
 *   must click Allow again.
 */
export type MailboxStatus = "connected" | "reconnect_needed";

/** A company's mailbox as a screen may see it. The secret is not in it. */
export type MailboxConnectionRow = {
  id: string;
  /** The address mailsift reported when the mailbox was connected. */
  email_address: string;
  status: MailboxStatus;
  /** When access was found ended. Null while connected. */
  access_ended_at: string | null;
  /** The sign-in account that clicked Allow last. Null when that account is gone. */
  connected_by: string | null;
  connected_at: string;
};

/** The encrypted secret of a company's mailbox. For the mailsift client only. */
export type MailboxSecretRow = {
  secret_encrypted: string;
};

export type NewMailboxConnection = {
  emailAddress: string;
  /** Already encrypted. This repository never sees a plain secret. */
  secretEncrypted: string;
  connectedBy: string;
};

/** The database's code for "this would break a unique rule". */
const UNIQUE_RULE_BROKEN = "23505";

// One text on one line on purpose: the Supabase library reads the column
// names out of this exact text to know the shape of a row. The secret's
// column is not in it.
const COLUMNS = "id, email_address, status, access_ended_at, connected_by, connected_at";

/**
 * The mailbox_connections table: one row per company, and no row while no
 * mailbox is connected. It lives in core because the worker reads a company's
 * secret too, from the task that lists a job's emails.
 *
 * Company separation: every function takes the company's ID first and reaches
 * the table only through `forTenant`, which adds the company filter itself.
 *
 * The secret: there are two reads, and they never mix. `find` is for screens
 * and does not ask the database for the secret's column at all. `findSecret`
 * gives the encrypted secret and nothing else, and is called only where a
 * pass is made from it. So no answer of the API can hold a secret by mistake.
 */
export class MailboxConnectionRepository {
  constructor(private readonly db: SupabaseClient) {}

  /** The company's mailbox without its secret, or null when none is connected. */
  async find(tenantId: string): Promise<MailboxConnectionRow | null> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("mailbox_connections", COLUMNS)
      .maybeSingle();

    if (error) throw toDatabaseError("mailbox_connections select", error);
    return data as MailboxConnectionRow | null;
  }

  /** The company's encrypted mailbox secret, or null when none is connected. */
  async findSecret(tenantId: string): Promise<MailboxSecretRow | null> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("mailbox_connections", "secret_encrypted")
      .maybeSingle();

    if (error) throw toDatabaseError("mailbox_connections select secret", error);
    return data as MailboxSecretRow | null;
  }

  /**
   * Saves a fresh connection: a first one adds the company's row, a later one
   * (a reconnect) replaces the secret in the same row. Either way the mailbox
   * is `connected` afterwards.
   *
   * A company has one row at most; that is a rule in the database. So the row
   * is changed first, and added only when there was none. Two first connects
   * at the same moment would both try to add: the database lets one in, and
   * the refused one changes the row the other just added.
   */
  async save(tenantId: string, connection: NewMailboxConnection): Promise<MailboxConnectionRow> {
    const values = {
      email_address: connection.emailAddress,
      secret_encrypted: connection.secretEncrypted,
      status: "connected" satisfies MailboxStatus,
      access_ended_at: null,
      connected_by: connection.connectedBy,
      connected_at: new Date().toISOString(),
    };

    const changed = await this.change(tenantId, values);
    if (changed) return changed;

    const { data, error } = await forTenant(this.db, tenantId)
      .insert("mailbox_connections", values)
      .select(COLUMNS)
      .single();

    if (error?.code === UNIQUE_RULE_BROKEN) {
      const again = await this.change(tenantId, values);
      if (again) return again;
    }
    if (error) throw toDatabaseError("mailbox_connections insert", error);
    return data as MailboxConnectionRow;
  }

  /**
   * Notes that Google no longer accepts the company's secret. Only a
   * connected mailbox is changed, so the time kept is the first time it was
   * found, and a call for a company with no mailbox does nothing.
   */
  async markAccessEnded(tenantId: string): Promise<void> {
    const { error } = await forTenant(this.db, tenantId)
      .update("mailbox_connections", {
        status: "reconnect_needed" satisfies MailboxStatus,
        access_ended_at: new Date().toISOString(),
      })
      .eq("status", "connected" satisfies MailboxStatus);

    if (error) throw toDatabaseError("mailbox_connections mark ended", error);
  }

  /**
   * Notes that the company's secret works after all, on a row that says access
   * has ended. A row that is already `connected` is not touched.
   */
  async markWorking(tenantId: string): Promise<void> {
    const { error } = await forTenant(this.db, tenantId)
      .update("mailbox_connections", {
        status: "connected" satisfies MailboxStatus,
        access_ended_at: null,
      })
      .eq("status", "reconnect_needed" satisfies MailboxStatus);

    if (error) throw toDatabaseError("mailbox_connections mark working", error);
  }

  /**
   * Removes the company's row, and with it our copy of the secret. A company
   * with no row is not an error: afterwards no mailbox is connected, which is
   * what was asked for.
   */
  async remove(tenantId: string): Promise<void> {
    const { error } = await forTenant(this.db, tenantId).delete("mailbox_connections");

    if (error) throw toDatabaseError("mailbox_connections delete", error);
  }

  /** Changes the company's row and gives it back, or null when the company has none. */
  private async change(
    tenantId: string,
    values: Record<string, unknown>,
  ): Promise<MailboxConnectionRow | null> {
    const { data, error } = await forTenant(this.db, tenantId)
      .update("mailbox_connections", values)
      .select(COLUMNS)
      .maybeSingle();

    if (error) throw toDatabaseError("mailbox_connections update", error);
    return data as MailboxConnectionRow | null;
  }
}
