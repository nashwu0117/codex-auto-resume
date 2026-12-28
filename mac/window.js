// The Codex Queue window (JavaScript for Automation, evaluated by the small app that install.sh makes).
// `folder` is where this file and queue.sh are.
function codexQueue(folder) {
  ObjC.import('Cocoa');
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
  const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const ask = (...args) => JSON.parse(app.doShellScript(
    ['/bin/sh', `${folder}/queue.sh`, ...args].map(quote).join(' '), { alteringLineEndings: false }));

  // The same language the plugin answers in.
  let state = ask('state');
  const zh = state.zh ?? /^zh/.test(ObjC.unwrap($.NSLocale.preferredLanguages.objectAtIndex(0)));
  const t = zh ? {
    title: 'Codex 排隊訊息',
    intro: '用量用完時也能先排隊，恢復後會自動送到你選的對話。',
    add: '加入排隊', list: (n) => `排隊中（${n}）…`, close: '關閉',
    added: (when) => (when ? `✓ 已排隊，${when}自動送出。` : '✓ 已排隊，目前有用量，馬上就會送出。'),
    typeFirst: '請先輸入訊息。',
    listTitle: '選取要刪除的訊息', listWhen: (when) => (when ? `${when}依序送出` : '用量恢復後依序送出'),
    remove: '刪除', back: '返回', empty: '目前沒有排隊的訊息。',
    removed: (n) => `已刪除 ${n} 則。`,
    errors: {
      node: '需要 Node.js 18 以上：https://nodejs.org',
      plugin: '找不到 codex-auto-resume 插件，請先安裝。',
      none: 'Codex 沒有回傳任何對話，請稍後再試。',
    },
  } : {
    title: 'Codex Queue',
    intro: 'Queue a message while you are out of usage. It is sent to the conversation you choose when usage resets.',
    add: 'Queue', list: (n) => `Waiting (${n})…`, close: 'Close',
    added: (when) => (when ? `✓ Queued. Sends automatically ${when}.` : '✓ Queued. You have usage, so it sends in a moment.'),
    typeFirst: 'Type a message first.',
    listTitle: 'Select messages to delete', listWhen: (when) => `Sending in order ${when || 'when your usage resets'}`,
    remove: 'Delete', back: 'Back', empty: 'No messages are waiting.',
    removed: (n) => `Deleted ${n}.`,
    errors: {
      node: 'Node.js 18 or newer is needed: https://nodejs.org',
      plugin: 'The codex-auto-resume plugin is not installed.',
      none: 'Codex did not return any conversations. Please try again.',
    },
  };

  const fail = (code) => app.displayAlert(t.title, { message: t.errors[code] || code, as: 'critical' });

  // Returns 1000 for the first button, 1001 for the second and so on. The last one answers Esc.
  function show(title, info, view, buttons, focus) {
    const alert = $.NSAlert.alloc.init;
    alert.messageText = title;
    alert.informativeText = info;
    alert.accessoryView = view;
    buttons.forEach((name) => alert.addButtonWithTitle(name));
    alert.buttons.lastObject.keyEquivalent = '\u001b';
    alert.layout;
    if (focus) alert.window.initialFirstResponder = focus;
    $.NSApp.activateIgnoringOtherApps(true);
    return Number(alert.runModal);
  }

  function manage() {
    if (!state.waiting.length) { app.displayAlert(t.title, { message: t.empty }); return null; }
    const row = 24;
    const height = state.waiting.length * row;
    const list = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, 424, height));
    const boxes = state.waiting.map((item, i) => {
      const box = $.NSButton.alloc.initWithFrame($.NSMakeRect(6, height - (i + 1) * row, 412, row));
      box.setButtonType($.NSButtonTypeSwitch);
      box.title = `${item.title}：${item.text}`;
      box.toolTip = box.title;
      box.cell.lineBreakMode = $.NSLineBreakByTruncatingTail;
      list.addSubview(box);
      return box;
    });
    const scroll = $.NSScrollView.alloc.initWithFrame($.NSMakeRect(0, 0, 440, Math.min(height, 8 * row)));
    scroll.hasVerticalScroller = height > 8 * row;
    scroll.drawsBackground = false;
    scroll.documentView = list;
    list.scrollPoint($.NSMakePoint(0, height));
    if (show(t.listTitle, t.listWhen(state.when), scroll, [t.remove, t.back]) !== 1000) return null;
    const removed = state.waiting.filter((item, i) => Number(boxes[i].state) === 1 && ask('remove', item.session, item.id).ok);
    return t.removed(removed.length);
  }

  $.NSApplication.sharedApplication;
  let status = t.intro;
  let draft = '';
  let chosen = null;
  for (;;) {
    if (state.error) return fail(state.error);
    if (!state.conversations.length) return fail('none');

    const view = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, 440, 172));
    const popup = $.NSPopUpButton.alloc.initWithFramePullsDown($.NSMakeRect(-2, 142, 444, 28), false);
    // Menu items are added directly because addItemWithTitle drops repeated names.
    state.conversations.forEach(({ title, folder: project }) => popup.menu.addItem(
      $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(project ? `${title}  —  ${project}` : title, null, '')));
    popup.selectItemAtIndex(Math.max(0, state.conversations.findIndex(({ id }) => id === chosen)));

    const scroll = $.NSScrollView.alloc.initWithFrame($.NSMakeRect(0, 0, 440, 132));
    scroll.hasVerticalScroller = true;
    scroll.borderType = $.NSBezelBorder;
    const input = $.NSTextView.alloc.initWithFrame($.NSMakeRect(0, 0, 424, 132));
    input.richText = false;
    input.allowsUndo = true;
    input.automaticQuoteSubstitutionEnabled = false;
    input.automaticDashSubstitutionEnabled = false;
    input.font = $.NSFont.systemFontOfSize(13);
    input.textContainerInset = $.NSMakeSize(4, 6);
    input.autoresizingMask = $.NSViewWidthSizable;
    input.string = draft;
    scroll.documentView = input;
    view.addSubview(popup);
    view.addSubview(scroll);

    const answer = show(t.title, status, view, [t.add, t.list(state.waiting.length), t.close], input);
    draft = ObjC.unwrap(input.string);
    chosen = state.conversations[Number(popup.indexOfSelectedItem)].id;

    if (answer === 1000) {
      if (!draft.trim()) { status = t.typeFirst; continue; }
      const result = ask('add', chosen, draft);
      if (result.error) return fail(result.error);
      status = t.added(result.when);
      draft = '';
    } else if (answer === 1001) {
      status = manage() || t.intro;
    } else return undefined;
    state = ask('state');
  }
}
