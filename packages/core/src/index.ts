// The one entry file of the core package. The API and the worker import from
// "@siftmerit/core", and everything core offers is listed here.
//
// Core is read as TypeScript source in development (see `exports` in
// package.json), so there is no compile step and no watch script.

export { loadSettings, sharedEnvSchema } from "./env.js";
export type { SharedEnv } from "./env.js";
export { createLogger } from "./logger.js";
export type { Logger, LoggerOptions } from "./logger.js";
export { createSecretClient, DatabaseError, databaseEnvShape, toDatabaseError } from "./database.js";
export type { DatabaseEnv } from "./database.js";
export { forTenant } from "./tenant-db.js";
export type { TenantFunction, TenantTable } from "./tenant-db.js";
export { AiCallRepository } from "./ai-calls.repository.js";
export type { AiCallErrorCode, AiCallResult, AiCallRow, NewAiCall } from "./ai-calls.repository.js";
export { AI_PAUSE_DEFAULT_MS, createAiPause } from "./ai/ai-pause.js";
export type { AiPause } from "./ai/ai-pause.js";
export { AiCallError, createAiCaller } from "./ai/call.js";
export type { AiCaller, AiCallInput } from "./ai/call.js";
export type { OutsideText } from "./ai/data-block.js";
export { costUsd, KNOWN_MODELS, MODEL_PRICES } from "./ai/prices.js";
export type { AiModel, ModelPrice, TokenCounts } from "./ai/prices.js";
export { AI_THINKING_LEVELS, aiEnvShape } from "./ai/settings.js";
export type { AiEnv, AiPurpose, AiThinking } from "./ai/settings.js";
export { MailboxConnectionRepository } from "./mailbox-connections.repository.js";
export type {
  MailboxConnectionRow,
  MailboxSecretRow,
  MailboxStatus,
  NewMailboxConnection,
} from "./mailbox-connections.repository.js";
export {
  createCompanyMailboxes,
  MailboxChangedError,
  MailboxNotConnectedError,
  sameMailboxAddress,
} from "./mailbox/company-mailboxes.js";
export type { CompanyMailboxes } from "./mailbox/company-mailboxes.js";
export { MailboxError } from "./mailbox/errors.js";
export type { MailboxErrorCode, MailboxErrorSource } from "./mailbox/errors.js";
export type {
  FetchedEmail,
  FetchedEmailFile,
  ListedEmail,
  MailAttachmentType,
  MailboxProfile,
  MailSearch,
  MailSearchPage,
} from "./mailbox/mailsift-client.js";
export type { MailCallContext } from "./mailbox/pass.js";
export {
  createMailSpeedGuard,
  GMAIL_UNITS_PER_MINUTE,
  MAIL_UNITS_BUDGET,
  MAIL_UNITS_FETCH_EMAIL,
  mailUnitsForEmail,
  mailUnitsForSearchPage,
} from "./mailbox/mail-speed.js";
export type { MailRoom, MailSpeedGuard } from "./mailbox/mail-speed.js";
export { GOOGLE_TOKEN_URL, mailboxEnvShape } from "./mailbox/settings.js";
export type { MailboxEnv } from "./mailbox/settings.js";
export {
  MAIL_SEARCH_MAX_DAYS_BACK,
  MAIL_SEARCH_MAX_PAGES,
  MAIL_SEARCH_PAGE_SIZE,
  MAIL_SEARCH_STALE_AFTER_MS,
  mailSearchStart,
  searchMailPage,
} from "./mail-search/search-page.js";
export type { MailSearchDeps, MailSearchPageResult } from "./mail-search/search-page.js";
export { cvFileKind } from "./mail-search/cv-files.js";
export { fetchJobEmail, FileNotReadError, filesToKeep } from "./cv-reading/fetch-email.js";
export type { CvReadingDeps, FetchEmailResult } from "./cv-reading/fetch-email.js";
export { checkEmailFiles, FILE_TEXT_MIN_CHARS, hasEnoughText } from "./cv-reading/free-check.js";
export type { EmailFilesCheck } from "./cv-reading/free-check.js";
export {
  checkCvAnswer,
  CV_FILE_CHARS_MAX,
  CV_FILES_SENT_MAX,
  readJobEmailCv,
} from "./cv-reading/read-cv.js";
export type {
  CvAnswer,
  CvFacts,
  CvReading,
  CvRefusal,
  ReadCvDeps,
  ReadCvResult,
} from "./cv-reading/read-cv.js";
export {
  CANDIDATE_EDUCATION_MAX,
  CANDIDATE_EMAIL_MAX,
  CANDIDATE_LINK_MAX,
  CANDIDATE_LINKS_MAX,
  CANDIDATE_NAME_MAX,
  CANDIDATE_PHONE_MAX,
  CANDIDATE_PLACE_MAX,
  CANDIDATE_ROLE_MAX,
  CANDIDATE_SKILL_MAX,
  CANDIDATE_SKILLS_MAX,
  CANDIDATE_SUMMARY_MAX,
  CANDIDATE_YEARS_MAX,
  CandidateRepository,
} from "./candidates.repository.js";
export type { NewCandidate, SaveCandidateResult } from "./candidates.repository.js";
export {
  MASK_EMAIL,
  MASK_NUMBER,
  MASK_NUMBER_MIN_DIGITS,
  maskText,
} from "./masking/mask-text.js";
export type { MaskedText } from "./masking/mask-text.js";
export {
  closeReadingRoundIfDone,
  CV_READING_EMPTY_ROUND_AFTER_MS,
  CV_READING_ROUND_SIZE,
  CV_READING_STALE_AFTER_MS,
  stopReadingRound,
} from "./cv-reading/round.js";
export {
  cleanSubject,
  NAME_PART_MAX_WORDS,
  senderAddress,
  senderName,
} from "./mail-search/clean-subject.js";
export {
  EMAIL_READING_STATUSES,
  JOB_EMAIL_FILE_TEXT_MAX,
  JOB_EMAIL_FILES_KEPT_MAX,
  JOB_EMAIL_SUBJECT_MAX,
  JobEmailRepository,
} from "./job-emails.repository.js";
export type {
  EmailFileText,
  EmailReadingCounts,
  EmailReadingEnding,
  EmailReadingError,
  EmailReadingStatus,
  JobEmailCouldNotRead,
  JobEmailCounts,
  JobEmailFileKind,
  JobEmailFileNoText,
  JobEmailFileTextRow,
  JobEmailForReading,
  JobEmailGroupCursor,
  JobEmailGroupRow,
  JobEmailInGroupCursor,
  JobEmailInGroupRow,
  JobEmailResultRow,
  PickedFrom,
  LeaveOutResult,
  NewJobEmail,
  NewJobEmailFile,
} from "./job-emails.repository.js";
export { JobCreateKeyUsedError, JobRepository } from "./jobs.repository.js";
export type { JobRow, JobStatus, JobSummaryRow, NewJob } from "./jobs.repository.js";
export {
  IF_SILENT_MARKS,
  JobRequirementRepository,
  REQUIREMENT_KINDS,
  REQUIREMENT_TEXT_MAX,
  REQUIREMENTS_MAX,
} from "./job-requirements.repository.js";
export type {
  AddRequirementResult,
  ChangeRequirementResult,
  ConfirmRequirementsResult,
  IfSilent,
  JobRequirementRow,
  NewRequirement,
  RemoveRequirementResult,
  ReopenRequirementsResult,
  ReplaceRequirementsResult,
  RequirementChange,
  RequirementKind,
} from "./job-requirements.repository.js";
export { checkDraft, draftRequirements } from "./requirements/draft.js";
export type {
  DraftRefusal,
  DraftRequirementsDeps,
  DraftRequirementsResult,
} from "./requirements/draft.js";
export { decryptSecret, encryptSecret, isSecretKey, SecretUnreadableError } from "./secret-encryption.js";
export { WorkRunAlreadyActiveError, WorkRunRepository } from "./work-runs.repository.js";
export type {
  WorkRunError,
  WorkRunKind,
  WorkRunNote,
  WorkRunRow,
  WorkRunStatus,
} from "./work-runs.repository.js";
export {
  AI_WAITS_MAX,
  createCvReadingWorker,
  CV_READING_CEILING,
  createMailSearchWorker,
  createQueueTroubleLogger,
  createRequirementsWorker,
  CV_READING_AT_A_TIME,
  CV_READING_QUEUE_NAME,
  CV_READING_TRIES,
  cvReadingItemId,
  CvReadingQueue,
  cvReadingWorkItemSchema,
  isFinalFailure,
  isWorkerLost,
  MAIL_SEARCH_AT_A_TIME,
  MAIL_SEARCH_QUEUE_NAME,
  MAIL_SEARCH_TRIES,
  mailSearchItemId,
  MailSearchQueue,
  mailSearchWorkItemSchema,
  NoMoreTriesError,
  putAside,
  putAsideForAi,
  PutAsideError,
  QueueUnavailableError,
  REQUIREMENTS_AT_A_TIME,
  REQUIREMENTS_QUEUE_NAME,
  REQUIREMENTS_TRIES,
  RequirementsQueue,
  requirementsWorkItemSchema,
  WorkQueue,
} from "./queue.js";
export type {
  CvReadingWorkItem,
  MailSearchWorkItem,
  QueuedCvReadingWorkItem,
  QueuedMailSearchWorkItem,
  QueuedRequirementsWorkItem,
  RequirementsWorkItem,
} from "./queue.js";
