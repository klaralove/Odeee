/* Minimal ambient declarations for Chrome Extension MV3 APIs */
declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      tab?: tabs.Tab;
      url?: string;
      id?: string;
    }
    const id: string | undefined;
    const lastError: { message?: string } | undefined;
    function getURL(path: string): string;
    function sendMessage(message: unknown, callback?: (response: unknown) => void): Promise<unknown>;
    const onMessage: {
      addListener(
        callback: (
          message: any,
          sender: MessageSender,
          sendResponse: (response?: any) => void
        ) => boolean | void
      ): void;
      removeListener(callback: (...args: any[]) => void): void;
    };
    const onInstalled: {
      addListener(callback: (details: any) => void): void;
    };
  }

  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      title?: string;
      active?: boolean;
    }
    function get(tabId: number): Promise<Tab>;
    function query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function sendMessage(tabId: number, message: unknown): Promise<any>;
    function create(createProperties: { url: string }): Promise<Tab>;
    const onUpdated: {
      addListener(
        callback: (tabId: number, changeInfo: { url?: string; status?: string }, tab: Tab) => void
      ): void;
      removeListener(callback: (...args: any[]) => void): void;
    };
    const onActivated: {
      addListener(callback: (activeInfo: { tabId: number; windowId: number }) => void): void;
      removeListener(callback: (...args: any[]) => void): void;
    };
    const onRemoved: {
      addListener(callback: (tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }) => void): void;
      removeListener(callback: (...args: any[]) => void): void;
    };
  }

  namespace scripting {
    function executeScript(injection: {
      target: { tabId: number };
      files?: string[];
    }): Promise<unknown>;
    function insertCSS(injection: {
      target: { tabId: number };
      files?: string[];
    }): Promise<unknown>;
  }

  namespace sidePanel {
    function setPanelBehavior(options: { openPanelOnActionClick: boolean }): Promise<void>;
    function open(options: { tabId?: number; windowId?: number }): Promise<void>;
  }

  namespace storage {
    const local: {
      get(keys: string | string[] | null): Promise<Record<string, any>>;
      set(items: Record<string, any>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
  }
}
