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
      <div className="cr-card p-5 text-center space-y-3">
        <h3 className="font-heading text-lg font-bold text-[#111111]">
          Quick 3-question check
        </h3>
        <p className="font-body text-[#111111]">
          Say "quiz me" or tap below for 3 spoken questions on the section you just read.
        </p>
        <button
          type="button"
          onClick={onStartQuiz}
          className="cr-btn-primary w-full"
        >
          Start quiz
        </button>
      </div>
    );
  }

  const score = questions.filter((q) => q.correct === true).length;

  return (
    <div className="space-y-4">
      {error && (
        <div className="cr-card-soft p-4 font-body text-[#111111]">{error}</div>
      )}

      {loading && (
        <div className="cr-card-soft p-4 font-body text-[#111111]">
          Generating 3 spoken questions...
        </div>
      )}

      {questions.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="font-heading text-base font-bold tabular-nums text-[#111111]">
              {completed
                ? `Score: ${score} / ${questions.length}`
                : `Question ${Math.min(currentQuestionIndex + 1, questions.length)} of ${questions.length}`}
            </span>
            <button
              type="button"
              onClick={onStartQuiz}
              className="cr-btn-secondary !min-h-[38px] !px-3.5"
            >
              New quiz
            </button>
          </div>

          <div className="space-y-2.5">
            {questions.map((q, idx) => {
              const isCurrent = !completed && idx === currentQuestionIndex;
              return (
                <div
                  key={q.index}
                  className={isCurrent ? 'cr-card-soft p-4 space-y-1.5' : 'cr-card p-4 space-y-1.5'}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-body text-[#111111]">
                      <span className="font-heading font-bold tabular-nums mr-1.5">
                        Q{q.index}.
                      </span>
                      {q.question}
                    </p>
                    {q.correct === true && <Check className="w-5 h-5 text-[#111111] shrink-0" />}
                    {q.correct === false && <X className="w-5 h-5 text-[#111111] shrink-0" />}
                  </div>

                  {q.userAnswer && (
                    <p className="font-body text-sm text-[#111111] pt-1 border-t border-[#F2F2EE]">
                      Your answer: {q.userAnswer}
                    </p>
                  )}
                  {q.feedback && (
                    <p className="font-body text-sm font-semibold text-[#111111]">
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
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={typedAnswer}
                onChange={(e) => setTypedAnswer(e.target.value)}
                placeholder="Speak or type your answer..."
                className="flex-1 min-w-0 min-h-[48px] px-4 bg-[#FFFFFF] border-2 border-[#111111] rounded-full font-body text-[#111111] focus:outline-none focus:bg-[#FFF6A8]"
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
