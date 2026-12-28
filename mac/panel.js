// While you are out of usage, this takes the place of Codex's own input box, which the app has
// turned off: type and press Enter as usual, and the message waits until usage is back.
// JavaScript for Automation, run by the small background app that install.sh makes.
// `folder` is where this file and queue.sh are.
function codexQueue(folder) {
  ObjC.import('Cocoa');
  ObjC.bindFunction('AXIsProcessTrustedWithOptions', ['bool', ['id']]);
  ObjC.bindFunction('AXUIElementCreateApplication', ['id', ['int']]);
  ObjC.bindFunction('AXUIElementSetAttributeValue', ['int', ['id', 'id', 'id']]);
  ObjC.bindFunction('AXUIElementCopyAttributeValue', ['int', ['id', 'id', 'id *']]);

  const CODEX = 'com.openai.codex';
  const TICK = 0.25;
  const ROWS = 3;
  const PAD = 13;
  const FOOT = 44; // the row of controls under the text in Codex's input box
  const now = () => Date.now();
  const str = (value) => (value ? ObjC.unwrap(value) : undefined);

  const home = str($.NSHomeDirectory());
  const env = (name) => str($.NSProcessInfo.processInfo.environment.objectForKey(name));
  const limitFile = `${env('PLUGIN_DATA') || `${home}/.codex/plugins/data/codex-auto-resume-codex-auto-resume`}/limit.json`;

  const TEXT = {
    zh: {
      reset: (when) => `用量用完，${when}自動送出`, later: '用量恢復後',
      open: '目前有用量，請直接使用 Codex。用量用完時，這裡會自動變成可以排隊的輸入框。',
      back: '用量恢復了，按 Enter 會馬上送出',
      hint: '輸入訊息，按 Enter 排隊', choose: '選擇對話…', chooseFirst: '請先選擇對話',
      more: (n) => `前面還有 ${n} 則`, saving: '排隊中…', failed: '沒有排成功，請再按一次 Enter',
      hide: '先收起來', remove: '刪除',
      errors: { node: '需要 Node.js 18 以上：nodejs.org', plugin: '找不到 codex-auto-resume 插件，請先安裝' },
    },
    en: {
      reset: (when) => `Out of usage. Sends ${when}`, later: 'when your usage resets',
      open: 'You have usage, so just use Codex. When you run out, this becomes a box for queuing messages.',
      back: 'Usage is back, so Enter sends this right away',
      hint: 'Type a message and press Enter to queue it', choose: 'Choose a conversation…', chooseFirst: 'Choose a conversation first',
      more: (n) => `${n} earlier`, saving: 'Saving…', failed: 'That was not saved. Press Enter again',
      hide: 'Hide for now', remove: 'Delete',
      errors: { node: 'Node.js 18 or newer is needed: nodejs.org', plugin: 'The codex-auto-resume plugin is not installed' },
    },
  };
  let t = /^zh/.test(str($.NSLocale.preferredLanguages.objectAtIndex(0))) ? TEXT.zh : TEXT.en;

  // ---- queue.sh, run in the background so the box never freezes ----
  const jobs = [];
  function ask(args, done) {
    const task = $.NSTask.alloc.init;
    const output = $.NSPipe.pipe;
    task.launchPath = '/bin/sh';
    task.arguments = $([`${folder}/queue.sh`, ...args]);
    task.standardOutput = output;
    task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
    task.launch;
    jobs.push({ task, output, done });
  }
  function collect() {
    for (const job of jobs.filter(({ task }) => !task.isRunning)) {
      jobs.splice(jobs.indexOf(job), 1);
      const data = job.output.fileHandleForReading.readDataToEndOfFile;
      let result = {};
      try { result = JSON.parse(str($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding))); } catch (e) {}
      job.done(result);
    }
  }

  let introUntil = 0; // opened by hand: says what this is for a few seconds

  // ---- where Codex is, and which conversation it shows ----
  const attribute = (element, name) => {
    const value = Ref();
    return $.AXUIElementCopyAttributeValue(element, $(name), value) === 0 ? value[0] : null;
  };
  const numbers = (value) => (str(value.description).match(/[xywh]:(-?[\d.]+)/g) || []).map((n) => Number(n.slice(2)));
  const frame = (element) => {
    const at = attribute(element, 'AXPosition');
    const size = attribute(element, 'AXSize');
    if (!at || !size) return null;
    const [x, y] = numbers(at);
    const [w, h] = numbers(size);
    return { x, y, w, h };
  };

  let found = null; // from the last search: page, input, and whether Codex described its contents
  let searched = 0;
  // Codex describes its contents only after being asked, about two seconds later, and forgets it
  // when it restarts. Asking again too soon would start that wait over.
  let described = null; // { pid, codex, since, asked }
  function describe(codex, pid) {
    if (!described || described.pid !== pid) {
      found = null;
      described = { pid, codex, since: now(), asked: 0 };
    }
    if ((found && found.readable) || now() - described.asked < 8000) return;
    described.asked = now();
    $.AXUIElementSetAttributeValue(codex, $('AXEnhancedUserInterface'), $(true));
  }
  function stopDescribing() {
    if (described) $.AXUIElementSetAttributeValue(described.codex, $('AXEnhancedUserInterface'), $(false));
    described = found = null;
  }

  function search(window, bounds) {
    searched = now();
    const queue = [window];
    let page = null;
    let best = null;
    let n = 0;
    for (; queue.length && n < 4000; n++) {
      const element = queue.shift();
      const role = str(attribute(element, 'AXRole'));
      if (role === 'AXWebArea') {
        // Codex fills its window; anything narrower is a website in its built-in browser.
        const at = frame(element);
        if (at && at.w < bounds.w * 0.8) continue;
        page = page || element;
      }
      if (role === 'AXTextArea') {
        const at = frame(element);
        // Codex's input is the widest text box near the bottom of the window.
        if (at && at.w > 200 && at.y + at.h > bounds.y + bounds.h - 260 && (!best || at.w > best.at.w)) best = { element, at };
        continue;
      }
      const children = attribute(element, 'AXChildren');
      if (children) for (let i = 0; i < children.count; i++) queue.push(children.objectAtIndex(i));
    }
    found = { page, input: best && best.element, readable: n > 150 };
  }

  function look(pid) {
    const codex = $.AXUIElementCreateApplication(pid);
    const window = attribute(codex, 'AXFocusedWindow');
    const bounds = window && frame(window);
    if (!bounds || bounds.w < 500 || bounds.h < 300) return null;
    describe(codex, pid);
    let at = found && found.input && frame(found.input);
    if (!at && now() - searched > (found && found.readable ? 3000 : 500)) {
      search(window, bounds);
      at = found.input && frame(found.input);
    }
    // Wait for the exact place rather than showing up somewhere else first.
    if (!at && !(found && found.readable) && now() - described.since < 6000) return null;
    // Settings and similar pages have no input box, so there is nothing to attach to.
    if (!at && found && found.readable) return null;
    const focused = attribute(codex, 'AXFocusedUIElement');
    const typing = Boolean(at && focused && str(attribute(focused, 'AXRole')) === 'AXTextArea'
      && JSON.stringify(frame(focused)) === JSON.stringify(at));
    return { bounds, input: at, typing, title: found && found.page ? str(attribute(found.page, 'AXTitle')) : undefined };
  }

  // Without the Accessibility permission only the window's outline is known.
  function outline(pid) {
    const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || [];
    const window = windows.find((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0 && w.kCGWindowBounds.Height > 300);
    if (!window) return null;
    const { X: x, Y: y, Width: w, Height: h } = window.kCGWindowBounds;
    return { bounds: { x, y, w, h } };
  }

  // ---- the box ----
  let state = {};
  let limited = false;
  let hidden = false;
  let note = null;
  let chosen = null;
  let title;
  let drawn = '';
  let menu = '';
  let busy = false;
  let rows = [];

  ObjC.registerSubclass({
    name: 'CodexQueuePanel', superclass: 'NSPanel',
    methods: { canBecomeKeyWindow: { types: ['bool', []], implementation: () => true } },
  });
  const guarded = (f) => (sender) => { try { f(sender); } catch (e) { $.NSLog($(`Codex Queue: ${e} ${e.line}`)); } };
  const action = (f) => ({ types: ['void', ['id']], implementation: guarded(f) });
  ObjC.registerSubclass({
    name: 'CodexQueueActions',
    methods: {
      'tick:': action(() => tick()),
      'send:': action(() => send()),
      'pick:': action(() => pick()),
      'hide:': action(() => { hidden = true; introUntil = 0; panel.orderOut(null); }),
      'remove:': action((sender) => remove(rows[Number(sender.tag)])),
      // Shift+Enter starts a new line, as in Codex.
      'control:textView:doCommandBySelector:': {
        types: ['bool', ['id', 'id', 'selector']],
        implementation(control, editor, command) {
          const event = $.NSApp.currentEvent;
          const shift = !event.isNil() && (Number(event.modifierFlags) & (1 << 17));
          if (!shift || !/^insert(Newline|LineBreak):$/.test(String(command))) return false;
          editor.insertNewlineIgnoringFieldEditor(null);
          return true;
        },
      },
    },
  });
  const actions = $.CodexQueueActions.alloc.init;

  const rect = (x, y, w, h) => $.NSMakeRect(x, y, w, h);
  const label = (size, color) => {
    const view = $.NSTextField.labelWithString('');
    view.font = $.NSFont.systemFontOfSize(size);
    view.textColor = color;
    view.lineBreakMode = $.NSLineBreakByTruncatingTail;
    return view;
  };
  const button = (symbol, help, selector) => {
    const view = $.NSButton.buttonWithImageTargetAction(
      $.NSImage.imageWithSystemSymbolNameAccessibilityDescription(symbol, help), actions, selector);
    view.bordered = false;
    view.contentTintColor = $.NSColor.secondaryLabelColor;
    view.toolTip = help;
    return view;
  };

  // Borderless and non-activating: Codex stays the active app while you type here.
  const panel = $.CodexQueuePanel.alloc.initWithContentRectStyleMaskBackingDefer(rect(0, 0, 720, 96), 128, 2, false);
  panel.releasedWhenClosed = false;
  panel.hidesOnDeactivate = false;
  panel.opaque = false;
  panel.backgroundColor = $.NSColor.clearColor;
  panel.level = 3;
  panel.collectionBehavior = 1 | 64 | 256; // every Space, also next to a full-screen Codex
  panel.hasShadow = true;
  panel.title = 'Codex Queue';
  const box = $.NSBox.alloc.initWithFrame(rect(0, 0, 720, 96));
  box.boxType = 4;
  box.titlePosition = 0;
  box.cornerRadius = 20;
  box.borderWidth = 1;
  box.borderColor = $.NSColor.separatorColor;
  box.contentViewMargins = $.NSMakeSize(0, 0);
  panel.contentView = box;
  const content = box.contentView;

  const status = label(12, $.NSColor.secondaryLabelColor);
  const popup = $.NSPopUpButton.alloc.initWithFramePullsDown(rect(0, 0, 200, 24), false);
  popup.controlSize = 1;
  popup.bordered = false;
  popup.font = $.NSFont.systemFontOfSize(12);
  popup.target = actions;
  popup.action = 'pick:';
  const hide = button('minus', t.hide, 'hide:');
  const field = $.NSTextField.alloc.initWithFrame(rect(0, 0, 200, 20));
  field.font = $.NSFont.systemFontOfSize(14);
  field.bezeled = false;
  field.drawsBackground = false;
  field.focusRingType = 1;
  field.cell.sendsActionOnEndEditing = false;
  field.cell.wraps = true;
  field.cell.scrollable = false;
  field.target = actions;
  field.action = 'send:';
  field.delegate = actions;
  // Measures what is being typed without disturbing the field, or a half-typed Chinese word.
  const measure = $.NSTextFieldCell.alloc.initTextCell('');
  measure.font = field.font;
  measure.wraps = true;
  [status, popup, hide, field].forEach((view) => content.addSubview(view));
  const lines = Array.from({ length: ROWS }, (_, i) => {
    const text = label(12, $.NSColor.labelColor);
    const cross = button('xmark', t.remove, 'remove:');
    cross.tag = i;
    content.addSubview(text);
    content.addSubview(cross);
    return { text, cross };
  });
  const more = label(12, $.NSColor.secondaryLabelColor);
  content.addSubview(more);

  const say = (text, ms = 6000) => { note = { text, until: now() + ms }; };

  function pick() {
    const index = Number(popup.indexOfSelectedItem) - 1;
    chosen = index < 0 ? null : state.conversations[index].id;
  }

  function send() {
    const text = str(field.stringValue);
    if (busy || !text.trim()) return;
    if (!chosen) { say(t.chooseFirst); return; }
    busy = true;
    say(t.saving, 20000);
    ask(['add', chosen, text], (result) => {
      busy = false;
      if (result.ok) {
        note = null;
        // Keep anything typed while this was being saved.
        const current = str(field.stringValue);
        field.stringValue = current.startsWith(text) ? current.slice(text.length) : current;
      } else say(t.errors[result.error] || result.error || t.failed);
      refresh();
    });
  }

  function remove(item) {
    if (item) ask(['remove', item.session, item.id], refresh);
  }

  // The conversation on screen is chosen for you until you pick another one.
  function follow(shown) {
    const list = state.conversations || [];
    if (shown !== undefined && shown !== title) {
      const match = list.find((c) => c.name === shown);
      if (match || list.length) {
        title = shown;
        chosen = match ? match.id : null;
      }
    }
    const key = JSON.stringify(list.map((c) => [c.id, c.title]));
    if (key !== menu) {
      menu = key;
      popup.removeAllItems;
      const add = (text) => popup.menu.addItem($.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(text, null, ''));
      add(t.choose);
      list.forEach((c) => add(c.folder ? `${c.title}  —  ${c.folder}` : c.title));
    }
    const index = 1 + list.findIndex((c) => c.id === chosen);
    if (Number(popup.indexOfSelectedItem) !== index) popup.selectItemAtIndex(index);
  }

  const typedText = () => {
    const editor = field.currentEditor;
    return str(editor.isNil() ? field.stringValue : editor.string);
  };
  // Stays until a message you had started is sent, even if usage comes back meanwhile.
  const inUse = () => limited || Boolean(typedText().trim());

  // Covers exactly Codex's input box. Only what does not fit there, such as waiting messages or
  // more lines of text, grows upwards.
  function draw({ bounds, input }) {
    const all = state.waiting || [];
    const waiting = !inUse() ? [] : chosen ? all.filter((item) => item.session === chosen) : all;
    rows = waiting.slice(-ROWS); // the newest, where a typo most likely is
    const extra = waiting.length - rows.length;
    const width = input ? input.w + PAD * 2 : Math.min(740, bounds.w - 40);
    const inner = width - PAD * 2;
    const x = input ? input.x - PAD : bounds.x + (bounds.w - width) / 2;
    const bottom = input ? input.y + input.h + FOOT : bounds.y + bounds.h - 16;
    measure.stringValue = typedText();
    const typed = Number(measure.cellSizeForBounds(rect(0, 0, inner, 10000)).height);
    const text = Math.max(input ? input.h : 40, Math.min(typed, 160));
    const list = rows.length * 24 + (extra ? 20 : 0) + (rows.length ? 8 : 0);
    const height = PAD + list + text + FOOT;
    if (note && now() > note.until) note = null;
    const about = state.error ? t.errors[state.error] || state.error
      : note ? note.text
      : limited ? t.reset(state.when || t.later) : inUse() ? t.back : t.open;
    // The conversation on screen needs no menu; it is only for when that is not known.
    const menuShown = inUse() && (!title || !chosen || title !== (state.conversations.find((c) => c.id === chosen) || {}).name);
    const dark = /Dark/.test(str(panel.effectiveAppearance.name));

    const key = JSON.stringify([x, bottom, width, height, about, rows, extra, menuShown, dark, inUse()]);
    if (key === drawn) return;
    drawn = key;
    box.fillColor = dark ? $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.18, 0.18, 0.18, 1) : $.NSColor.whiteColor;
    // Cocoa counts from the bottom of the main screen, Accessibility from its top.
    const screen = $.NSScreen.screens.objectAtIndex(0).frame.size.height;
    panel.setFrameDisplay(rect(x, screen - bottom, width, height), true);
    let y = height - PAD + 3;
    more.hidden = !extra;
    if (extra) {
      y -= 20;
      more.stringValue = t.more(extra);
      more.frame = rect(PAD, y, inner, 17);
    }
    lines.forEach(({ text: line, cross }, i) => {
      const item = rows[i];
      line.hidden = !item;
      cross.hidden = !item;
      if (!item) return;
      y -= 24;
      line.stringValue = `${extra + i + 1}. ${chosen ? '' : `${item.title}：`}${item.text}`;
      line.toolTip = line.stringValue;
      line.frame = rect(PAD, y + 3, inner - 34, 17);
      cross.frame = rect(PAD + inner - 22, y, 22, 22);
    });
    field.hidden = !inUse();
    field.frame = rect(PAD - 2, FOOT, inner + 4, text);
    const menuWidth = menuShown ? Math.min(280, inner * 0.45) : 0;
    status.stringValue = about;
    status.frame = rect(PAD, 14, inner - menuWidth - 34, 17);
    popup.hidden = !menuShown;
    popup.frame = rect(PAD + inner - menuWidth - 28, 10, menuWidth, 24);
    hide.frame = rect(PAD + inner - 22, 11, 22, 22);
  }

  // ---- keeping up to date ----
  let refreshed = 0;
  let refreshing = false;
  let stamp;
  function refresh() {
    if (refreshing) return;
    refreshing = true;
    ask(['state', 'usage'], (result) => {
      refreshing = false;
      refreshed = now();
      stamp = changed();
      state = result.conversations || result.error ? result : state;
      if (result.zh !== undefined) t = result.zh ? TEXT.zh : TEXT.en;
      field.placeholderString = t.hint;
      hide.toolTip = t.hide;
      if (typeof result.limited === 'boolean') {
        if (result.limited && !limited) hidden = false;
        limited = result.limited;
      }
    });
  }
  // The plugin writes this file the moment Codex reports the limit.
  const changed = () => {
    const info = $.NSFileManager.defaultManager.attributesOfItemAtPathError(limitFile, null);
    return info.isNil() ? 0 : Number(info.fileModificationDate.timeIntervalSince1970);
  };
  function due() {
    const age = now() - refreshed;
    if (age > 300000) return true;
    if (limited && state.resetAt && now() > state.resetAt + 5000 && age > 10000) return true;
    if (limited && age > 30000) return true;
    return age > 2000 && changed() !== stamp;
  }

  function tick() {
    collect();
    // Also while other apps are in front, so held messages are never left without a sender.
    if ((state.waiting || []).length && now() - refreshed > 300000) refresh();
    const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    if (front.isNil() || str(front.bundleIdentifier) !== CODEX) {
      if (panel.isVisible) panel.orderOut(null);
      hidden = false; // put away only until you come back to Codex
      return;
    }
    if (due()) refresh();
    if (!(inUse() && !hidden) && now() > introUntil) {
      if (panel.isVisible) panel.orderOut(null);
      if (!inUse()) stopDescribing();
      return;
    }
    const pid = Number(front.processIdentifier);
    const place = $.AXIsProcessTrustedWithOptions($()) ? look(pid) : outline(pid);
    if (!place) { panel.orderOut(null); return; }
    follow(place.title);
    draw(place);
    if (!panel.isVisible) panel.orderFrontRegardless;
    // The cursor is in the input box underneath, so typing belongs here.
    if (inUse() && place.typing && !panel.isKeyWindow) {
      panel.makeKeyWindow;
      if (field.currentEditor.isNil()) panel.makeFirstResponder(field);
    }
  }

  const askPermission = () => $.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: true }));
  let timer;
  return {
    start() {
      field.placeholderString = t.hint;
      const seen = $.NSUserDefaults.standardUserDefaults;
      if (!seen.boolForKey('askedForAccessibility')) {
        seen.setBoolForKey(true, 'askedForAccessibility');
        askPermission();
      }
      timer = $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(TICK, actions, 'tick:', null, true);
      refresh();
    },
    // Opening the app by hand brings a hidden box back, or says what it is for.
    reopen() {
      askPermission();
      introUntil = now() + 6000;
      hidden = false;
      refresh();
      // macOS ignores a background app that asks to bring another one forward; `open` may.
      $.NSTask.launchedTaskWithLaunchPathArguments('/usr/bin/open', $(['-b', CODEX]));
    },
  };
}
