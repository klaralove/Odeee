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
      <div className="cr-card p-6 text-center space-y-3">
        <h3 className="font-heading text-base font-semibold text-[var(--cr-ink)]">
          Explain this section
        </h3>
        <p className="font-body text-sm text-[var(--cr-ink-secondary)] max-w-sm mx-auto">
          Say &ldquo;explain that&rdquo; for a plain-English breakdown, &ldquo;recap&rdquo; if you zoned out, or &ldquo;go deeper&rdquo; for web sources.
        </p>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={onExpoundCurrent}
            className="cr-btn-primary"
          >
            <Sparkles className="w-4 h-4" />
            Explain this section
          </button>
          {onFindMoreArticles && (
            <button
              type="button"
              onClick={onFindMoreArticles}
              className="cr-btn-secondary"
            >
              <BookOpen className="w-4 h-4" />
              Related articles
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-4 rounded-2xl bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline)] font-body text-sm text-[var(--cr-ink)]">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-5">
          {(loadingAnswer || result.spokenAnswer || result.question) && (
            <div className="cr-card p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--cr-hairline)]">
                <span className="font-heading text-sm font-semibold tabular-nums text-[var(--cr-ink)]">
                  Section {result.paragraphIndex}
                </span>
                {result.grounded ? (
                  <span className="font-label text-[11px] inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--cr-wash)] text-[var(--cr-ink-secondary)]">
                    <Globe className="w-3 h-3" />
                    Web-grounded
                  </span>
                ) : (
                  <span className="font-label text-[11px] text-[var(--cr-muted)]">Spoken answer</span>
                )}
              </div>

              {result.question && (
                <p className="font-body text-sm text-[var(--cr-ink)] bg-[var(--cr-wash)] px-3.5 py-2.5 rounded-xl">
                  {result.question}
                </p>
              )}

              {loadingAnswer ? (
                <div
                  role="status"
                  aria-busy="true"
                  className="bg-[var(--cr-bg)] px-3.5 py-3 rounded-xl border border-[var(--cr-hairline)] space-y-2"
                >
                  <div className="flex items-center gap-2 font-body text-sm text-[var(--cr-ink-secondary)]">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Searching &amp; explaining...</span>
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
                <p className="font-body text-[15px] leading-relaxed text-[var(--cr-ink)] whitespace-pre-line">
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
              className="bg-[var(--cr-bg)] px-4 py-3 rounded-2xl border border-[var(--cr-hairline)] space-y-2"
            >
              <div className="flex items-center gap-2 font-body text-sm text-[var(--cr-ink-secondary)]">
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
            <div className="space-y-3">
              <div className="px-1 flex flex-wrap items-center justify-between gap-2">
                <span className="font-label text-xs text-[var(--cr-muted)]">Verified web sources</span>
                <div className="flex items-center gap-1.5">
                  {onFindMoreArticles && (
                    <button
                      type="button"
                      onClick={onFindMoreArticles}
                      disabled={loadingArticles || loadingArticlesSummary || loadingAnswer}
                      className="font-label text-[11px] px-3 py-1 rounded-full border border-[var(--cr-hairline)] bg-[var(--cr-surface)] hover:bg-[var(--cr-wash)] text-[var(--cr-ink-secondary)] hover:text-[var(--cr-ink)] cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {loadingArticles ? 'Searching...' : 'More articles'}
                    </button>
                  )}
                  {result.articles.length > 0 && onSummarizeArticles && (
                    <button
                      type="button"
                      onClick={onSummarizeArticles}
                      disabled={loadingArticles || loadingArticlesSummary || loadingAnswer}
                      className={`font-label text-[11px] px-3 py-1 rounded-full border inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors ${
                        result.spokenArticlesSummary || loadingArticlesSummary
                          ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)] border-[var(--cr-ink)]'
                          : 'bg-[var(--cr-surface)] text-[var(--cr-ink-secondary)] border-[var(--cr-hairline)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
                      }`}
                    >
                      {loadingArticlesSummary ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3 h-3" aria-hidden="true" />
                      )}
                      {loadingArticlesSummary ? 'Summarizing...' : 'Summarize'}
                    </button>
                  )}
                </div>
              </div>

              {(loadingArticlesSummary || result.spokenArticlesSummary) && (
                <div className="p-4 rounded-2xl bg-[var(--cr-bg)] border border-[var(--cr-hairline)] space-y-2">
                  <span className="font-label text-xs block text-[var(--cr-muted)]">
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
                    <p className="font-body text-sm leading-relaxed text-[var(--cr-ink)] whitespace-pre-line">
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
                      className="font-body text-xs px-2.5 py-1 rounded-full bg-[var(--cr-wash)] text-[var(--cr-ink-secondary)]"
                    >
                      {q}
                    </span>
                  ))}
                </div>
              )}

              {result.articles.length > 0 && (
                <>
                  <p className="px-1 font-body text-xs text-[var(--cr-muted)]">
                    Tap an article or say &ldquo;open article 1&rdquo;.
                  </p>
                  <ul className="divide-y divide-[var(--cr-hairline)] border-t border-b border-[var(--cr-hairline)]">
                    {result.articles.map((article, idx) => {
                      const safeHref = sanitizeExternalUrl(article.url);

                      return (
                        <li key={`${article.url}_${idx}`} className="py-3 px-1 space-y-1">
                          {safeHref ? (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => {
                                e.preventDefault();
                                onOpenUrl(safeHref);
                              }}
                              className="group flex items-center justify-between gap-2 text-[var(--cr-ink)] hover:opacity-80 transition-opacity"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                {article.isBestPick && (
                                  <Star className="w-3.5 h-3.5 fill-[var(--cr-yellow)] text-[var(--cr-ink)] shrink-0" />
                                )}
                                <span className="font-heading text-sm font-medium truncate group-hover:underline">
                                  {idx + 1}. {article.title}
                                </span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0 font-label text-[11px] text-[var(--cr-muted)]">
                                <span className="truncate max-w-[110px]">{article.siteName}</span>
                                <ExternalLink className="w-3 h-3" />
                              </span>
                            </a>
                          ) : (
                            <div className="flex items-center gap-2 text-[var(--cr-ink)]">
                              {article.isBestPick && (
                                <Star className="w-3.5 h-3.5 fill-[var(--cr-yellow)] text-[var(--cr-ink)] shrink-0" />
                              )}
                              <span className="font-heading text-sm font-medium truncate">
                                {idx + 1}. {article.title}
                              </span>
                            </div>
                          )}

                          <p className="font-body text-xs leading-relaxed text-[var(--cr-ink-secondary)]">
                            {article.isBestPick && article.bestPickReason && (
                              <span className="font-medium text-[var(--cr-ink)]">
                                Best pick: {article.bestPickReason}.{' '}
                              </span>
                            )}
                            {article.summary}
                          </p>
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
          className="cr-card p-5 space-y-2.5 text-[var(--cr-ink)]"
        >
          <div className="flex items-center gap-2 font-body text-sm text-[var(--cr-ink-secondary)]">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            <span>{loadingArticles ? 'Finding related articles...' : 'Searching & explaining...'}</span>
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
