import type { SqlRow } from '../../../../postgres/row.js';
import type { RawSectionResult,SnapshotQuestion } from '../attempt.types.js';
import { ExamMode,ToeicAttemptStatus } from '../attempt.types.js';
import type { GeneratedToeicVariant } from '../generated-toeic.js';
export type AttemptRow = SqlRow<Attempt>;
export interface Attempt {
    examPublicationRevision?: number;
    userId: string;
    examId: string | null;
    generatedVariant?: GeneratedToeicVariant | null;
    examSnapshot?: {
        _id: string;
        name: string;
        slug?: string;
    };
    mode: ExamMode;
    selectedParts: number[];
    questionSnapshot: SnapshotQuestion[];
    answers: Record<string, string>;
    revealedAnswers?: Record<string, string>;
    audioPlayCounts: Record<string, number>;
    flaggedQuestions: string[];
    currentQuestionIndex: number;
    partResults?: (RawSectionResult & {
        part: number;
    })[];
    listeningResult?: RawSectionResult;
    readingResult?: RawSectionResult;
    resultVersion?: number;
    totalCorrect?: number;
    incorrectAnswers?: number;
    unansweredQuestions?: number;
    listeningCorrect?: number;
    readingCorrect?: number;
    accuracy?: number;
    durationSpent?: number;
    status: ToeicAttemptStatus | 'COMPLETED';
    startedAt: Date;
    completedAt?: Date;
    expiresAt?: Date;
    timeLimitSeconds?: number;
    /** Active-time clock, kept in payload; see attempt-clock.ts. */
    /** @jsonbPayload Active-time clock stored in attempts.payload. */
    activeSeconds?: number;
    /** @jsonbPayload Active-time clock stored in attempts.payload. */
    activeSince?: Date | string | null;
    /** @jsonbPayload Active-time clock stored in attempts.payload. */
    lastSeenAt?: Date | string | null;
    submittedAt?: Date;
    totalQuestions: number;
    answeredQuestions: number;
    correctAnswers: number;
    score?: number;
}
