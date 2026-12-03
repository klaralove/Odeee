import { BookOpen, ExternalLink, Globe, Loader2, Play, Sparkles, Star } from 'lucide-react';
import { sanitizeExternalUrl } from '../core/apiClient';
import type { ExpoundResult } from '../core/types';

interface ExpoundPanelProps {
  result: ExpoundResult | null;
  loadingAnswer: boolean;
  loadingArticles?: boolean;
  loadingArticlesSummary?: boolean;
  error: string | null;
  awaitingContinue: boolean;
  onContinueReading: () => void;
  onOpenUrl: (url: string) => void;
  onExpoundCurrent: () => void;
  onFindMoreArticles?: () => void;
  onSummarizeArticles?: () => void;
}

export function ExpoundPanel({
  result,
  loadingAnswer,
  loadingArticles = false,
  loadingArticlesSummary = false,
  error,
  awaitingContinue,
  onContinueReading,
  onOpenUrl,
  onExpoundCurrent,
  onFindMoreArticles,
  onSummarizeArticles,
}: ExpoundPanelProps) {
  if (!result && !loadingAnswer && !loadingArticles && !error) {
    return (
      <div className="cr-card p-5 text-center space-y-3">
        <h3 className="font-heading text-lg font-bold text-[#111111]">
          Expound on this paragraph
        </h3>
        <p className="font-body text-[#111111]">
          Say "expound" for a simple spoken explanation. Say "go deeper" or "give me related articles" when you want extra articles.
        </p>
        <div className="space-y-2">
          <button
            type="button"
            onClick={onExpoundCurrent}
            className="cr-btn-primary w-full"
          >
            <Sparkles className="w-4 h-4" />
            Expound current paragraph
          </button>
          {onFindMoreArticles && (
            <button
              type="button"
              onClick={onFindMoreArticles}
              className="cr-btn-secondary w-full"
            >
              <BookOpen className="w-4 h-4" />
              Go deeper · Related articles
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="cr-card-soft p-4 font-body text-[#111111]">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {(loadingAnswer || result.spokenAnswer || result.question) && (
            <div className="cr-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F2F2EE]">
                <span className="font-heading text-base font-bold tabular-nums text-[#111111]">
                  Paragraph {result.paragraphIndex}
                </span>
                {result.grounded ? (
                  <span className="font-label inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border-2 border-[#111111] bg-[#FFE600] text-[#111111]">
                    <Globe className="w-3.5 h-3.5" />
                    Web-grounded
                  </span>
                ) : (
                  <span className="font-label text-[#111111]">Spoken answer</span>
                )}
              </div>

              {result.question && (
                <p className="font-body text-[#111111] bg-[#FFF6A8] px-3 py-2 rounded-[16px] border-2 border-[#111111]">
                  Question: {result.question}
                </p>
              )}

              {loadingAnswer ? (
                <div
                  role="status"
                  aria-busy="true"
                  className="bg-[#FFF6A8] px-3 py-2.5 rounded-[16px] border-2 border-[#111111] space-y-2"
                >
                  <div className="flex items-center gap-2 font-body font-semibold text-[#111111]">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Searching &amp; expounding...</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Generating grounded explanation"
                    className="cr-progress-track"
                  >
                    <div className="cr-progress-indeterminate" />
                  </div>
                </div>
              ) : (
                <p className="font-body text-[#111111] whitespace-pre-line">
                  {result.spokenAnswer}
                </p>
              )}

              {awaitingContinue && (
                <button
                  type="button"
                  onClick={onContinueReading}
                  className="cr-btn-primary w-full"
                >
                  <Play className="w-4 h-4" />
                  Continue reading
                </button>
              )}

              {!loadingAnswer &&
                !loadingArticles &&
                result.articles.length === 0 &&
                onFindMoreArticles && (
                  <button
                    type="button"
                    onClick={onFindMoreArticles}
                    className="cr-btn-secondary w-full"
                  >
                    <BookOpen className="w-4 h-4" />
                    Go deeper · Get related articles
                  </button>
                )}
            </div>
          )}

          {loadingArticles && (
            <div
              role="status"
              aria-busy="true"
              className="bg-[#FFF6A8] px-3.5 py-2.5 rounded-[16px] border-2 border-[#111111] space-y-2"
            >
              <div className="flex items-center gap-2 font-body font-semibold text-[#111111]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>Finding related articles...</span>
              </div>
              <div
                role="progressbar"
                aria-label="Searching for related articles"
                className="cr-progress-track"
              >
                <div className="cr-progress-indeterminate" />
              </div>
            </div>
          )}

          {(result.articles.length > 0 || (result.webSearchQueries && result.webSearchQueries.length > 0)) && (
            <div className="space-y-2.5">
              <div className="px-1 flex flex-wrap items-center justify-between gap-2">
                <span className="font-label text-[#111111]">Verified web sources</span>
                <div className="flex items-center gap-1.5">
                  {onFindMoreArticles && (
                    <button
                      type="button"
                      onClick={onFindMoreArticles}
                      disabled={loadingArticles || loadingArticlesSummary || loadingAnswer}
                      className="font-label text-[11px] px-2.5 py-1 rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFF6A8] cursor-pointer disabled:opacity-60"
                    >
                      {loadingArticles ? 'Searching...' : 'More articles'}
                    </button>
                  )}
                  {result.articles.length > 0 && onSummarizeArticles && (
                    <button
                      type="button"
                      onClick={onSummarizeArticles}
                      disabled={loadingArticles || loadingArticlesSummary || loadingAnswer}
                      className={`font-label text-[11px] px-2.5 py-1 rounded-full border-2 border-[#111111] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                        result.spokenArticlesSummary || loadingArticlesSummary
                          ? 'bg-[#FFE600]'
                          : 'bg-[#FFFFFF] hover:bg-[#FFF6A8]'
                      }`}
                    >
                      {loadingArticlesSummary ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3 h-3" aria-hidden="true" />
                      )}
                      {loadingArticlesSummary ? 'Summarizing...' : 'Summarize articles'}
                    </button>
                  )}
                </div>
              </div>

              {(loadingArticlesSummary || result.spokenArticlesSummary) && (
                <div className="p-3.5 rounded-[16px] border-2 border-[#111111] bg-[#FFF6A8] space-y-2">
                  <span className="font-label block text-[#111111]">
                    Summary of related articles
                  </span>
                  {loadingArticlesSummary ? (
                    <div
                      role="progressbar"
                      aria-label="Summarizing related articles"
                      className="cr-progress-track"
                    >
                      <div className="cr-progress-indeterminate" />
                    </div>
                  ) : (
                    <p className="font-body text-sm text-[#111111] whitespace-pre-line">
                      {result.spokenArticlesSummary}
                    </p>
                  )}
                </div>
              )}

              {result.webSearchQueries && result.webSearchQueries.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-1">
                  {result.webSearchQueries.map((q) => (
                    <span
                      key={q}
                      className="font-body text-xs px-2.5 py-1 rounded-full border-2 border-[#111111] bg-[#FFF6A8] text-[#111111]"
                    >
                      Search: {q}
                    </span>
                  ))}
                </div>
              )}

              {result.articles.length > 0 && (
                <>
                  <p className="px-1 font-body text-xs text-[#111111]">
                    Articles only open when you tap one or say &ldquo;open article 1&rdquo;.
                  </p>
                  <ul className="space-y-2.5">
                    {result.articles.map((article, idx) => {
                      const safeHref = sanitizeExternalUrl(article.url);
                      const chipBg = article.isBestPick ? 'bg-[#FFE600]' : 'bg-[#FFFFFF]';

                      return (
                        <li key={`${article.url}_${idx}`} className="space-y-1.5">
                        {safeHref ? (
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              onOpenUrl(safeHref);
                            }}
                            className={`flex items-center justify-between gap-2 px-4 py-2.5 rounded-full border-2 border-[#111111] ${chipBg} text-[#111111] hover:bg-[#FFF6A8] transition-colors`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              {article.isBestPick && (
                                <Star className="w-4 h-4 fill-[#111111] text-[#111111] shrink-0" />
                              )}
                              <span className="font-label truncate">
                                {idx + 1}. {article.title}
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0 font-label">
                              <span className="truncate max-w-[100px]">{article.siteName}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </span>
                          </a>
                        ) : (
                          <div
                            className={`flex items-center gap-2 px-4 py-2.5 rounded-full border-2 border-[#111111] ${chipBg} text-[#111111]`}
                          >
                            {article.isBestPick && (
                              <Star className="w-4 h-4 fill-[#111111] text-[#111111] shrink-0" />
                            )}
                            <span className="font-label truncate">
                              {idx + 1}. {article.title}
                            </span>
                          </div>
                        )}

                      <div className="px-3 font-body text-sm text-[#111111]">
                        {article.isBestPick && article.bestPickReason && (
                          <span className="font-bold">Best pick: {article.bestPickReason}. </span>
                        )}
                        <span>{article.summary}</span>
                      </div>
                    </li>
                  );
                })}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {!result && (loadingAnswer || loadingArticles) && (
        <div
          role="status"
          aria-busy="true"
          className="cr-card-soft p-4 space-y-2 text-[#111111]"
        >
          <div className="flex items-center gap-2 font-body font-semibold">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            <span>{loadingArticles ? 'Finding related articles...' : 'Searching & expounding...'}</span>
          </div>
          <div
            role="progressbar"
            aria-label={loadingArticles ? 'Searching for related articles' : 'Generating grounded explanation'}
            className="cr-progress-track"
          >
            <div className="cr-progress-indeterminate" />
          </div>
        </div>
      )}
    </div>
  );
}
