import { useState } from 'react';
import { Check, Play, Send, X } from 'lucide-react';
import type { QuizQuestion } from '../core/types';

interface QuizPanelProps {
  questions: QuizQuestion[];
  currentQuestionIndex: number;
  loading: boolean;
  error: string | null;
  completed: boolean;
  onStartQuiz: () => void;
  onSubmitAnswer: (answer: string) => void;
  onContinueReading: () => void;
}

export function QuizPanel({
  questions,
  currentQuestionIndex,
  loading,
  error,
  completed,
  onStartQuiz,
  onSubmitAnswer,
  onContinueReading,
}: QuizPanelProps) {
  const [typedAnswer, setTypedAnswer] = useState('');

  if (questions.length === 0 && !loading && !error) {
    return (
      <div className="cr-card p-6 text-center space-y-3">
        <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
          Quick 3-question check
        </h3>
        <p className="font-body text-sm text-[var(--cr-ink-secondary)] max-w-sm mx-auto">
          Say &ldquo;quiz me&rdquo; or tap below for 3 spoken questions on the section you just read.
        </p>
        <div className="pt-1">
          <button
            type="button"
            onClick={onStartQuiz}
            className="cr-btn-primary"
          >
            Start quiz
          </button>
        </div>
      </div>
    );
  }

  const score = questions.filter((q) => q.correct === true).length;

  return (
    <div className="space-y-4">
      {error && (
        <div className="p-4 rounded-2xl bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline)] font-body text-sm text-[var(--cr-ink)]">
          {error}
        </div>
      )}

      {loading && (
        <div className="p-4 rounded-2xl bg-[var(--cr-bg)] border border-[var(--cr-hairline)] font-body text-sm text-[var(--cr-ink-secondary)]">
          Generating 3 spoken questions...
        </div>
      )}

      {questions.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="font-heading text-sm font-semibold tabular-nums text-[var(--cr-ink)]">
              {completed
                ? `Score: ${score} / ${questions.length}`
                : `Question ${Math.min(currentQuestionIndex + 1, questions.length)} of ${questions.length}`}
            </span>
            <button
              type="button"
              onClick={onStartQuiz}
              className="cr-btn-secondary !min-h-[36px] !px-3.5 text-xs"
            >
              New quiz
            </button>
          </div>

          <div className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
            {questions.map((q, idx) => {
              const isCurrent = !completed && idx === currentQuestionIndex;
              return (
                <div
                  key={q.index}
                  className={`py-3.5 px-3 space-y-1.5 transition-colors ${
                    isCurrent ? 'bg-[var(--cr-highlight-soft)] rounded-xl my-1' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-body text-sm leading-relaxed text-[var(--cr-ink)]">
                      <span className="font-heading font-semibold tabular-nums mr-1.5 text-[var(--cr-muted)]">
                        Q{q.index}.
                      </span>
                      {q.question}
                    </p>
                    {q.correct === true && <Check className="w-4 h-4 text-[var(--cr-ink)] shrink-0 mt-0.5" />}
                    {q.correct === false && <X className="w-4 h-4 text-[var(--cr-muted)] shrink-0 mt-0.5" />}
                  </div>

                  {q.userAnswer && (
                    <p className="font-body text-xs text-[var(--cr-ink-secondary)] pt-1">
                      Your answer: {q.userAnswer}
                    </p>
                  )}
                  {q.feedback && (
                    <p className="font-body text-xs font-medium text-[var(--cr-ink)]">
                      {q.feedback}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {!completed && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!typedAnswer.trim()) return;
                onSubmitAnswer(typedAnswer.trim());
                setTypedAnswer('');
              }}
              className="flex items-center gap-2 pt-1"
            >
              <input
                type="text"
                value={typedAnswer}
                onChange={(e) => setTypedAnswer(e.target.value)}
                placeholder="Speak or type your answer..."
                className="cr-input flex-1 min-w-0 text-sm"
              />
              <button type="submit" className="cr-btn-primary">
                <Send className="w-4 h-4" />
                Check
              </button>
            </form>
          )}

          {completed && (
            <button
              type="button"
              onClick={onContinueReading}
              className="cr-btn-primary w-full"
            >
              <Play className="w-4 h-4" />
              Continue reading
            </button>
          )}
        </div>
      )}
    </div>
  );
}
