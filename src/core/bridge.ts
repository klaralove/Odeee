import {
  extractAndNumberPage,
  getSelectionStartIndex,
  getViewportFirstParagraphIndex,
  highlightParagraphOnPage,
  normalizeCourseUrl,
} from './domExtractor';
import type { CourseSource } from './types';

export interface PageBridge {
  extractActivePage(onMarkerClick?: (index: number) => void): Promise<CourseSource | null>;
  highlightParagraph(index: number | null): Promise<void>;
  getSelectionStart(): Promise<number | null>;
  getViewportStart(): Promise<number>;
  onUrlChanged(callback: (newUrl: string) => void): () => void;
  openExternalUrl(url: string): void;
}

/**
 * Bridge used when running inside the Web Companion (localhost:3000) against the live course DOM.
 */
export class DomSandboxBridge implements PageBridge {
  private getRoot: () => HTMLElement | null;
  private getScrollContainer?: () => HTMLElement | null;
  private getCurrentUrl: () => string;
  private getCurrentTitle: () => string;

  constructor(options: {
    getRoot: () => HTMLElement | null;
    getScrollContainer?: () => HTMLElement | null;
    getCurrentUrl: () => string;
    getCurrentTitle: () => string;
  }) {
    this.getRoot = options.getRoot;
    this.getScrollContainer = options.getScrollContainer;
    this.getCurrentUrl = options.getCurrentUrl;
    this.getCurrentTitle = options.getCurrentTitle;
  }

  public async extractActivePage(
    onMarkerClick?: (index: number) => void
  ): Promise<CourseSource | null> {
    const root = this.getRoot();
    if (!root) return null;
    return extractAndNumberPage({
      root,
      url: this.getCurrentUrl(),
      title: this.getCurrentTitle(),
      onMarkerClick,
    });
  }

  public async highlightParagraph(index: number | null): Promise<void> {
    const root = this.getRoot();
    if (!root) return;
    highlightParagraphOnPage(index, root);
  }

  public async getSelectionStart(): Promise<number | null> {
    const root = this.getRoot();
    if (!root) return null;
    return getSelectionStartIndex(root);
  }

  public async getViewportStart(): Promise<number> {
    const root = this.getRoot();
    if (!root) return 1;
    return getViewportFirstParagraphIndex(root, this.getScrollContainer?.());
  }

  public onUrlChanged(callback: (newUrl: string) => void): () => void {
    const handler = () => callback(window.location.href);
    window.addEventListener('hashchange', handler);
    window.addEventListener('popstate', handler);
    return () => {
      window.removeEventListener('hashchange', handler);
      window.removeEventListener('popstate', handler);
    };
  }

  public openExternalUrl(url: string): void {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      const a = document.createElement('a');
      a.href = parsed.toString();
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    } catch {
      // ignore invalid URLs
    }
  }
}

/**
 * Bridge used inside the Chrome Extension Side Panel communicating with content.js & background.js.
 * Binds to the extracted course tab so the user can switch tabs and work while listening.
 */
export class ChromeExtensionBridge implements PageBridge {
  private markerClickHandler?: (index: number) => void;
  private boundTabId: number | null = null;
  private boundNormalizedUrl = '';

  private async getActiveTab(): Promise<chrome.tabs.Tab | null> {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] ?? null;
  }

  private async getTargetTabId(): Promise<number | null> {
    if (this.boundTabId !== null) {
      try {
        const tab = await chrome.tabs.get(this.boundTabId);
        if (tab?.id) return tab.id;
      } catch {
        this.boundTabId = null;
      }
    }
    const active = await this.getActiveTab();
    return active?.id ?? null;
  }

  private async ensureContentScript(tabId: number): Promise<void> {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'CR_PING' });
    } catch {
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    }
  }

  public async extractActivePage(
    onMarkerClick?: (index: number) => void
  ): Promise<CourseSource | null> {
    this.markerClickHandler = onMarkerClick;
    const activeTab = await this.getActiveTab();
    const tabId = activeTab?.id ?? null;
    if (!tabId) return null;

    this.boundTabId = tabId;
    if (activeTab?.url) {
      this.boundNormalizedUrl = normalizeCourseUrl(activeTab.url);
    }

    await this.ensureContentScript(tabId);
    const res = await chrome.tabs.sendMessage(tabId, { type: 'CR_EXTRACT' });
    const source = (res?.source as CourseSource) || null;
    if (source?.url) {
      this.boundNormalizedUrl = normalizeCourseUrl(source.url);
    }
    return source;
  }

  public async highlightParagraph(index: number | null): Promise<void> {
    const tabId = await this.getTargetTabId();
    if (!tabId) return;
    await chrome.tabs.sendMessage(tabId, { type: 'CR_HIGHLIGHT', index }).catch(() => undefined);
  }

  public async getSelectionStart(): Promise<number | null> {
    const tabId = await this.getTargetTabId();
    if (!tabId) return null;
    const res = await chrome.tabs.sendMessage(tabId, { type: 'CR_GET_SELECTION' }).catch(() => null);
    return typeof res?.index === 'number' ? res.index : null;
  }

  public async getViewportStart(): Promise<number> {
    const tabId = await this.getTargetTabId();
    if (!tabId) return 1;
    const res = await chrome.tabs.sendMessage(tabId, { type: 'CR_GET_VIEWPORT_START' }).catch(() => null);
    return typeof res?.index === 'number' ? res.index : 1;
  }

  public onUrlChanged(callback: (newUrl: string) => void): () => void {
    const listener = (message: any, sender: chrome.runtime.MessageSender) => {
      if (message?.type === 'CR_URL_CHANGED' && typeof message.url === 'string') {
        const msgTabId = typeof message.tabId === 'number' ? message.tabId : sender.tab?.id;
        if (this.boundTabId !== null && msgTabId !== undefined && msgTabId !== this.boundTabId) {
          return;
        }
        const nextNorm = normalizeCourseUrl(message.url);
        if (this.boundNormalizedUrl && nextNorm === this.boundNormalizedUrl) {
          return;
        }
        this.boundNormalizedUrl = nextNorm;
        callback(message.url);
      } else if (message?.type === 'CR_MARKER_CLICKED' && typeof message.index === 'number') {
        if (
          this.boundTabId !== null &&
          sender.tab?.id !== undefined &&
          sender.tab.id !== this.boundTabId
        ) {
          return;
        }
        this.markerClickHandler?.(message.index);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }

  public openExternalUrl(url: string): void {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      const safeUrl = parsed.toString();
      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        void chrome.tabs.create({ url: safeUrl });
      } else {
        const a = document.createElement('a');
        a.href = safeUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      }
    } catch {
      // ignore invalid URLs
    }
  }
}
