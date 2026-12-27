import { execFileSync } from 'node:child_process';

const TEXT = {
  zh: {
    continue: '繼續',
    held: (n, when) => `已排隊（第 ${n} 則），${when}自動送出。打錯可輸入 q:del 刪除，q:list 查看全部。`,
    at: (time) => `預計 ${time} `,
    later: '用量恢復後',
    empty: '這個對話沒有排隊的訊息。',
    list: (when) => `排隊中，${when}依序送出：`,
    resume: '（繼續中斷的任務）',
    deleted: (line) => `已刪除：${line}`,
    noSuch: (n) => `沒有第 ${n} 則。輸入 q:list 查看編號。`,
    cleared: (n, resumed) => `已清空 ${n} 則排隊訊息${resumed ? '，並取消自動繼續' : ''}。`,
  },
  en: {
    continue: 'Continue',
    held: (n, when) => `Queued (#${n}). Sends automatically ${when}. Type q:del to delete it or q:list to see all.`,
    at: (time) => `around ${time}`,
    later: 'when your usage resets',
    empty: 'No messages are queued in this conversation.',
    list: (when) => `Queued, sending in order ${when}:`,
    resume: '(continue the interrupted task)',
    deleted: (line) => `Deleted: ${line}`,
    noSuch: (n) => `There is no message ${n}. Type q:list to see the numbers.`,
    cleared: (n, resumed) => `Cleared ${n} queued message${n === 1 ? '' : 's'}${resumed ? ' and cancelled the automatic continue' : ''}.`,
  },
};

function systemLanguage() {
  let locale = process.env.LC_ALL || process.env.LANG || '';
  if (process.platform === 'darwin') {
    try { locale += execFileSync('defaults', ['read', '-g', 'AppleLocale'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
  }
  return /zh|_TW|_HK/i.test(locale) ? 'zh' : 'en';
}

export const messages = (config = {}) => TEXT[config.language] ?? TEXT[systemLanguage()];

export function when(text, resetAt, now = Date.now()) {
  if (!resetAt || resetAt <= now) return text.later;
  const date = new Date(resetAt);
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.toDateString() === new Date(now).toDateString();
  return text.at(sameDay ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`);
}
