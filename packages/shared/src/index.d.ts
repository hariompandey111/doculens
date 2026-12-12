// Types shared by the API and the web app. A declaration file: nothing here exists at runtime,
// so neither side needs a build step for this package.

export type VersionStatus = "queued" | "processing" | "ready" | "failed" | "superseded";

export interface DocumentVersionDTO {
  id: string;
  versionNo: number;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: VersionStatus;
  error: string | null;
  pageCount: number | null;
  chunkCount: number | null;
  warnings: string[];
  createdAt: string;
  readyAt: string | null;
}

export type SummaryStatus = "none" | "pending" | "running" | "ready" | "failed";

export interface DocumentDTO {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The version answers are drawn from. Null until the first version is indexed. */
  currentVersion: DocumentVersionDTO | null;
  /** A version that is uploaded but not yet live (queued, processing or failed). */
  pendingVersion: DocumentVersionDTO | null;
  summary: string | null;
  topics: string[];
  suggestedQuestions: string[];
  summaryStatus: SummaryStatus;
  /** Things the user should know about the content, e.g. text that addresses an AI. */
  flags: string[];
}

export interface DocumentDetailDTO extends DocumentDTO {
  versions: DocumentVersionDTO[];
}

export interface CitationDTO {
  /** The [n] marker used in the answer text. */
  n: number;
  /** Null once the source is deleted or superseded. */
  chunkId: string | null;
  documentId: string | null;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  /** live: still the current version. superseded: a newer version replaced it. deleted: gone. */
  state: "live" | "superseded" | "deleted";
}

export type AnswerVerdict = "verified" | "partial" | "unverified" | "not_found" | "error" | "redacted";

export interface VerificationIssue {
  kind: "uncited_sentence" | "unknown_source" | "number_not_in_source" | "weak_support" | "contradicts_source";
  detail: string;
}

export interface MessageDTO {
  id: string;
  role: "user" | "assistant";
  content: string;
  verdict: AnswerVerdict | null;
  issues: VerificationIssue[];
  citations: CitationDTO[];
  model: string | null;
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface SourcePassageDTO {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  section: string | null;
  kind: "text" | "table";
  content: string;
  mimeType: string;
}

export interface UserDTO {
  id: string;
  email: string;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  chatModel: string;
}

export interface ModelOption {
  id: string;
  label: string;
  note: string;
}

/** Server-sent events emitted while an answer streams. */
export type ChatStreamEvent =
  | { type: "meta"; conversationId: string; userMessageId: string }
  | { type: "status"; stage: "rewriting" | "searching" | "answering" | "verifying" }
  | { type: "delta"; text: string }
  | { type: "done"; message: MessageDTO }
  | { type: "error"; message: string };

export interface ApiError {
  error: string;
  code?: string;
}
