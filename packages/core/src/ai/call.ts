// The one door to the AI model. Every AI call of the product goes through
// `call` below, so the rules for AI calls are kept in one place:
//
//   - the model and its thinking level come from the settings, by purpose
//   - text from outside is handed over as data, never as instructions
//   - a text of a person, such as a CV, has its contact details hidden first
//   - the provider is told not to keep the call (`store: false`)
//   - the answer has a fixed form, and code checks it before it is passed on
//   - every call is written to the cost log, also one that failed
//   - log lines hold IDs and numbers only, never the text
//
//   - after a "slow down" from the provider no call goes out until the
//     wait it named is over (the pause, `ai-pause.ts`)
//
// A call is tried once. The wrapper never waits and tries again itself: a
// second try is the work item's own, and an item that met the pause is put
// aside by its handler until the pause is over.

import { createOpenAI, type OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APICallError, generateText, NoObjectGeneratedError, Output, type LanguageModelUsage } from "ai";
import type { z } from "zod";
import { AiCallRepository, type AiCallErrorCode, type AiCallResult } from "../ai-calls.repository.js";
import type { Logger } from "../logger.js";
import { aiPauseMsFrom, type AiPause } from "./ai-pause.js";
import { buildDataBlocks, type OutsideText } from "./data-block.js";
import { costUsd, MODEL_PRICES, NO_TOKENS, type TokenCounts } from "./prices.js";
import { aiChoiceFor, type AiEnv, type AiPurpose } from "./settings.js";

/** A guard against a runaway bill: the longest answer a call may give, unless the caller says otherwise. */
const DEFAULT_MAX_OUTPUT_TOKENS = 4_000;

export type AiCallInput<Answer> = {
  /** What the call is for. It picks the model and is saved in the cost log. */
  purpose: AiPurpose;
  /** The company that pays. From the sign-in check or a checked work item, never from a request. */
  tenantId: string;
  /** The job the call is for, when there is one. */
  jobId?: string | null;
  /** The ID of the request or the work item, so the call can be found in the logs. */
  traceId: string;
  /** Our own words to the model: what to do and how. Never holds outside text. */
  instructions: string;
  /**
   * Every text that comes from outside: a CV, an email, a job description.
   * Each says whether it is masked before it is sent; a CV always is.
   */
  data: OutsideText[];
  /** The form of the answer. `name` is a short word for it, such as "cv_read". */
  answer: { name: string; schema: z.ZodType<Answer> };
  /**
   * The check by code, run after the form is right. It gives back the answer
   * (as it is, or cleaned) to accept it, or `null` to refuse it.
   * Example: "is every proof line really a line of the CV?"
   *
   * `sent` holds the texts of `data` as the model got them, masked where
   * asked, in the same order. A proof line is compared against these, not
   * against the original.
   */
  check?: (answer: Answer, sent: readonly string[]) => Answer | null;
  /** The longest answer allowed, in tokens. */
  maxOutputTokens?: number;
};

/**
 * A call that did not end with a checked answer.
 *
 * `result` says whether an answer came back at all, and `code` is the short
 * fixed word that is also in the cost log. The message is our own wording and
 * holds no text from the call. `cause` is the library's error, for a
 * developer's eyes only: it can repeat what we sent, so it is never logged.
 *
 * `waitMs` is set for the two codes of the pause, `rate_limited` and
 * `paused`: how long no AI call should be made.
 */
export class AiCallError extends Error {
  constructor(
    public readonly result: Exclude<AiCallResult, "ok">,
    public readonly code: AiCallErrorCode,
    cause?: unknown,
    public readonly waitMs?: number,
  ) {
    super(`The AI call ended with "${code}"`, { cause });
    this.name = "AiCallError";
  }
}

/** The library's token counts, as the cost log keeps them. A missing count is 0. */
function tokensOf(usage: LanguageModelUsage | undefined): TokenCounts {
  if (!usage) return NO_TOKENS;
  return {
    inputTokens: usage.inputTokens ?? 0,
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    thinkingTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
  };
}

/**
 * The words the provider puts into a 429 answer when waiting does not help:
 * the account has no credit left, or a spending limit is reached. It uses
 * the same number as for "slow down" and tells them apart in the body, as
 * the type or the code of the error.
 */
const NO_CREDIT_WORDS = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
]);

/** Whether a 429 answer says "no credit" and not "slow down". */
function saysNoCredit(responseBody: string | undefined): boolean {
  try {
    const body = JSON.parse(responseBody ?? "") as { error?: { type?: unknown; code?: unknown } };
    const words = [body.error?.type, body.error?.code];
    return words.some((word) => typeof word === "string" && NO_CREDIT_WORDS.has(word));
  } catch {
    // Not the form we know: taken for "slow down", which waits and asks again.
    return false;
  }
}

/** Turns whatever the library threw into our own error and the tokens that were used. */
function readFailure(error: unknown): { failure: AiCallError; tokens: TokenCounts } {
  // An answer came back, and it is not the form we asked for.
  if (NoObjectGeneratedError.isInstance(error)) {
    let code: AiCallErrorCode = "bad_form";
    if (error.finishReason === "length") code = "cut_off";
    if (error.finishReason === "content-filter") code = "refused";
    return { failure: new AiCallError("wrong_answer", code, error), tokens: tokensOf(error.usage) };
  }

  let code: AiCallErrorCode = "provider_error";
  let waitMs: number | undefined;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    code = "timeout";
  } else if (APICallError.isInstance(error)) {
    if (error.statusCode === 429) {
      if (saysNoCredit(error.responseBody)) code = "no_credit";
      else {
        code = "rate_limited";
        waitMs = aiPauseMsFrom(error.responseHeaders);
      }
    }
    if (error.statusCode === 401 || error.statusCode === 403) code = "bad_key";
  }
  return { failure: new AiCallError("failed", code, error, waitMs), tokens: NO_TOKENS };
}

/**
 * Builds the caller. A program that makes AI calls builds one at start and
 * hands it to whatever makes them.
 *
 * `pause` is the keeper of the pause after a "slow down". The worker hands
 * one in. A development command leaves it out and calls without the pause.
 */
export function createAiCaller(deps: {
  db: SupabaseClient;
  env: AiEnv;
  logger: Logger;
  pause?: AiPause;
}) {
  const openai = createOpenAI({ apiKey: deps.env.OPENAI_API_KEY });
  const costLog = new AiCallRepository(deps.db);

  /**
   * Makes one AI call and gives back the checked answer, or throws an
   * `AiCallError`. Either way the call is in the cost log afterwards.
   */
  async function call<Answer>(input: AiCallInput<Answer>): Promise<Answer> {
    const { model, thinking } = aiChoiceFor(deps.env, input.purpose);

    // While the AI calls are paused, no call is made: it would be refused,
    // and a refused call can count against the limit. There was no call, so
    // nothing goes into the cost log. When Redis cannot be asked, the call
    // goes on as if there were no pause.
    const pauseLeftMs = deps.pause ? await deps.pause.leftMs().catch(() => 0) : 0;
    if (pauseLeftMs > 0) {
      deps.logger.info("ai call not made: the AI calls are paused", {
        traceId: input.traceId,
        tenantId: input.tenantId,
        jobId: input.jobId ?? null,
        purpose: input.purpose,
        waitMs: pauseLeftMs,
      });
      throw new AiCallError("failed", "paused", undefined, pauseLeftMs);
    }

    const blocks = buildDataBlocks(input.data);
    const startedAt = Date.now();

    let answer: Answer | null = null;
    let failure: AiCallError | null = null;
    let tokens: TokenCounts = NO_TOKENS;

    try {
      const reply = await generateText({
        model: openai(model),
        // Our words first, then the rule that outside text is only data.
        instructions: `${input.instructions}\n\n${blocks.rule}`,
        prompt: blocks.text,
        output: Output.object({ schema: input.answer.schema, name: input.answer.name }),
        maxOutputTokens: input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        // A silent second try would cost money that nobody sees (see the top of this file).
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(deps.env.AI_TIMEOUT_MS),
        providerOptions: {
          openai: {
            // Never left out: without it OpenAI saves the text we sent and
            // the answer in our account until somebody deletes them.
            store: false,
            // Never left out: OpenAI's own default is "medium", which costs more.
            reasoningEffort: thinking,
          } satisfies OpenAILanguageModelResponsesOptions,
        },
      });
      tokens = tokensOf(reply.usage);

      // The form is right here: the library checked it against the schema.
      // Now the caller's own check by code.
      const checked = input.check ? input.check(reply.output, blocks.sent) : reply.output;
      if (checked === null) failure = new AiCallError("wrong_answer", "check_failed");
      else answer = checked;
    } catch (error) {
      ({ failure, tokens } = readFailure(error));
    }

    // "Slow down" holds for every call under our key, so the pause starts
    // for all of them. If the note cannot be written, this call's own caller
    // still waits; the others find out by a refused call of their own.
    if (failure?.code === "rate_limited" && failure.waitMs !== undefined && deps.pause) {
      await deps.pause.start(failure.waitMs).catch(() => undefined);
    }

    const facts = {
      traceId: input.traceId,
      tenantId: input.tenantId,
      jobId: input.jobId ?? null,
      purpose: input.purpose,
      model,
      thinking,
      result: (failure ? failure.result : "ok") as AiCallResult,
      error: failure ? failure.code : null,
      inputTokens: tokens.inputTokens,
      cachedInputTokens: tokens.cachedInputTokens,
      outputTokens: tokens.outputTokens,
      thinkingTokens: tokens.thinkingTokens,
      costUsd: costUsd(model, tokens),
      durationMs: Date.now() - startedAt,
    };

    try {
      await costLog.insert(input.tenantId, {
        jobId: facts.jobId,
        purpose: facts.purpose,
        provider: MODEL_PRICES[model].provider,
        model,
        thinking,
        inputTokens: facts.inputTokens,
        cachedInputTokens: facts.cachedInputTokens,
        outputTokens: facts.outputTokens,
        thinkingTokens: facts.thinkingTokens,
        costUsd: facts.costUsd,
        result: facts.result,
        error: facts.error,
        durationMs: facts.durationMs,
        traceId: facts.traceId,
      });
    } catch (error) {
      // The call is already paid for, so the answer is still passed on. The
      // numbers are in this line, from which the missing row can be rebuilt.
      deps.logger.error("ai call: the cost log row was not saved", {
        ...facts,
        reason: error instanceof Error ? error.message : "unknown",
      });
    }

    if (failure) {
      deps.logger.warn("ai call did not give a checked answer", facts);
      throw failure;
    }
    deps.logger.info("ai call", facts);
    return answer as Answer;
  }

  return { call };
}

export type AiCaller = ReturnType<typeof createAiCaller>;
