import Foundation

/// JavaScript injected at document start. It turns calls from the native touch
/// overlay into real KeyboardEvents on `window`, so the port's existing
/// capture-phase keyboard bridge (src/runtime/input_bridge.js) handles them.
enum KeyBridge {
    static let script = """
    (function () {
      if (window.__tmnfTouch) return;
      var KEY = {
        ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
        Enter: 'Enter', Escape: 'Escape', Space: ' ', Tab: 'Tab',
        Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
        Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
        ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', ControlRight: 'Control',
        AltLeft: 'Alt', AltRight: 'Alt', NumpadEnter: 'Enter',
        Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'",
        Backquote: '`', BracketLeft: '[', BracketRight: ']', Backslash: '\\\\'
      };
      function keyFor(code) {
        if (KEY[code]) return KEY[code];
        if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
        if (/^Digit[0-9]$/.test(code)) return code.slice(5);
        if (/^F[0-9]+$/.test(code)) return code;
        return code;
      }
      var down = {};
      function make(type, code) {
        var key = keyFor(code);
        var digit = key.length === 1 && key >= '0' && key <= '9';
        return new KeyboardEvent(type, {
          code: code,
          key: key,
          keyCode: digit ? key.charCodeAt(0) : 0,
          which: digit ? key.charCodeAt(0) : 0,
          bubbles: true,
          cancelable: true,
          repeat: false
        });
      }
      window.__tmnfTouch = {
        down: function (code) {
          if (!code || down[code]) return;
          down[code] = true;
          window.dispatchEvent(make('keydown', code));
        },
        up: function (code) {
          if (!down[code]) return;
          down[code] = false;
          window.dispatchEvent(make('keyup', code));
        },
        tap: function (code, ms) {
          this.down(code);
          var self = this;
          setTimeout(function () { self.up(code); }, ms || 90);
        },
        releaseAll: function () {
          for (var c in down) {
            if (down[c]) this.up(c);
          }
        }
      };

      // Native "Type" panel: typed text and special keys go through the same
      // window keydown/keyup path as a real keyboard. The page's input bridge
      // turns them into WM_KEYDOWN, WM_CHAR (from key), WM_KEYUP and DInput keys.
      window.__tmnfType = (function () {
        var SHIFTED_DIGITS = { '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', '$': 'Digit4', '%': 'Digit5', '^': 'Digit6', '&': 'Digit7', '*': 'Digit8', '(': 'Digit9', ')': 'Digit0' };
        var PUNCT = {
          '-': ['Minus', 189, false], '_': ['Minus', 189, true],
          '=': ['Equal', 187, false], '+': ['Equal', 187, true],
          '[': ['BracketLeft', 219, false], '{': ['BracketLeft', 219, true],
          ']': ['BracketRight', 221, false], '}': ['BracketRight', 221, true],
          '\\\\': ['Backslash', 220, false], '|': ['Backslash', 220, true],
          ';': ['Semicolon', 186, false], ':': ['Semicolon', 186, true],
          "'": ['Quote', 222, false], '"': ['Quote', 222, true],
          '`': ['Backquote', 192, false], '~': ['Backquote', 192, true],
          ',': ['Comma', 188, false], '<': ['Comma', 188, true],
          '.': ['Period', 190, false], '>': ['Period', 190, true],
          '/': ['Slash', 191, false], '?': ['Slash', 191, true],
          ' ': ['Space', 32, false]
        };
        function mapChar(ch) {
          if (ch >= 'a' && ch <= 'z') { var up = ch.toUpperCase(); return { code: 'Key' + up, key: ch, keyCode: up.charCodeAt(0), shiftKey: false }; }
          if (ch >= 'A' && ch <= 'Z') { return { code: 'Key' + ch, key: ch, keyCode: ch.charCodeAt(0), shiftKey: true }; }
          if (ch >= '0' && ch <= '9') { return { code: 'Digit' + ch, key: ch, keyCode: ch.charCodeAt(0), shiftKey: false }; }
          if (SHIFTED_DIGITS[ch]) { return { code: SHIFTED_DIGITS[ch], key: ch, keyCode: SHIFTED_DIGITS[ch].charCodeAt(5), shiftKey: true }; }
          var p = PUNCT[ch];
          if (p) return { code: p[0], key: ch, keyCode: p[1], shiftKey: p[2] };
          // Other characters (for example from a paste): WM_CHAR only.
          return { code: 'Unidentified', key: ch, keyCode: 0, shiftKey: false };
        }
        function emit(type, info) {
          window.dispatchEvent(new KeyboardEvent(type, {
            code: info.code,
            key: info.key,
            keyCode: info.keyCode,
            which: info.keyCode,
            shiftKey: !!info.shiftKey,
            bubbles: true,
            cancelable: true,
            repeat: false
          }));
        }
        var SPECIAL = {
          Enter: ['Enter', 13, 'Enter'],
          Tab: ['Tab', 9, 'Tab'],
          Backspace: ['Backspace', 8, 'Backspace'],
          ArrowLeft: ['ArrowLeft', 37, 'ArrowLeft'],
          ArrowRight: ['ArrowRight', 39, 'ArrowRight']
        };
        function tapSpecial(name) {
          var s = SPECIAL[name];
          if (!s) return;
          var info = { code: s[0], key: s[2], keyCode: s[1], shiftKey: false };
          emit('keydown', info);
          emit('keyup', info);
        }
        return {
          text: function (input) {
            if (input === null || input === undefined) return 0;
            var str = String(input);
            var count = 0;
            for (var i = 0; i < str.length; i++) {
              var ch = str.charAt(i);
              if (ch === '\\r') continue;
              if (ch === '\\n') { tapSpecial('Enter'); continue; }
              if (ch === '\\t') { tapSpecial('Tab'); continue; }
              var info = mapChar(ch);
              emit('keydown', info);
              emit('keyup', info);
              count++;
            }
            return count;
          },
          key: function (name) { tapSpecial(name); }
        };
      })();

      // Native cursor tap at a view point (CSS pixels): if a page element
      // (button, link, select, input...) is under the point, click it in the
      // page. Otherwise send a normal game mouse click at the cursor, so
      // in-game clicking works as before. Used by the cursor (Pad) mode.
      window.__tmnfCursorClick = function (clientX, clientY) {
        // One tap must produce one click: the native tap, a synthesized page
        // touch and a pointer release can all arrive for the same tap.
        // Collapse repeats at the same point within 100 ms.
        var now = performance.now();
        if (window.__tmnfLastClickAt && now - window.__tmnfLastClickAt < 100 &&
            Math.abs(clientX - window.__tmnfLastClickX) < 30 &&
            Math.abs(clientY - window.__tmnfLastClickY) < 30) return 'repeat';
        window.__tmnfLastClickAt = now;
        window.__tmnfLastClickX = clientX;
        window.__tmnfLastClickY = clientY;
        var el = null;
        try { el = document.elementFromPoint(clientX, clientY); } catch (e) {}
        if (el) {
          var tag = String(el.tagName || '').toUpperCase();
          if (tag === 'BODY' || tag === 'HTML' || el.id === 'stage' || el.id === 'glCanvas') el = null;
        }
        if (el) {
          var sel = el.closest ? el.closest('select') : null;
          if (sel) {
            // iOS does not open a native select from a script click, so a tap
            // moves to the next option (and sends the change event).
            if (sel.options && sel.options.length > 0) {
              sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
            return 'page';
          }
          var inp = el.closest ? el.closest('input, textarea') : null;
          if (inp) {
            try { inp.focus(); } catch (e2) {}
            if (inp.type === 'checkbox' || inp.type === 'radio' || inp.type === 'file') {
              try { inp.click(); } catch (e3) {}
            }
            return 'page';
          }
          var link = el.closest ? el.closest('a') : null;
          if (link) {
            try { link.click(); } catch (e4) {}
            return 'page';
          }
          var btn = el.closest ? el.closest('button, [role="button"]') : null;
          if (btn) {
            if (!btn.disabled) { try { btn.click(); } catch (e5) {} }
            return 'page';
          }
          try { el.click(); } catch (e6) {}
          return 'page';
        }
        if (window.__tmnfPointer) window.__tmnfPointer.click();
        return 'game';
      };

      // Open or close the page's own settings drawer (resolution, quality,
      // antialiasing, Sound, Advanced Stats, Pause). The drawer is a child of
      // the page header, which stays in the page. When no value is given, the
      // current state is toggled. The page's own menu button is clicked so
      // the page updates its own state (backdrop, aria, custom resolution).
      window.__tmnfSetPageMenu = function (open) {
        var d = document.getElementById('controlsDrawer');
        var b = document.getElementById('menuBackdrop');
        if (!d) return false;
        var want = (open === undefined || open === null) ? !d.classList.contains('open') : !!open;
        var btn = document.getElementById('btnMenu') || document.getElementById('btnImmersiveMenu');
        if (btn && typeof btn.click === 'function' && want !== d.classList.contains('open')) {
          btn.click();
        }
        if (want !== d.classList.contains('open')) {
          d.classList.toggle('open', want);
          if (b) b.classList.toggle('open', want);
        }
        return d.classList.contains('open');
      };

      // Two-finger scroll for the cursor (Pad) mode. Scrolls the nearest
      // scrollable element at the finger point (for example the open settings
      // drawer or the start overlay). Falls back to the page itself.
      window.__tmnfScroll = function (dx, dy, clientX, clientY) {
        if (!dx && !dy) return false;
        function isY(node, st) {
          return !!dy && node.scrollHeight > node.clientHeight + 1 &&
            (st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'overlay');
        }
        function isX(node, st) {
          return !!dx && node.scrollWidth > node.clientWidth + 1 &&
            (st.overflowX === 'auto' || st.overflowX === 'scroll' || st.overflowX === 'overlay');
        }
        function apply(node, canY, canX) {
          var beforeY = node.scrollTop, beforeX = node.scrollLeft;
          if (canY) node.scrollTop = beforeY + dy;
          if (canX) node.scrollLeft = beforeX + dx;
          return node.scrollTop !== beforeY || node.scrollLeft !== beforeX;
        }
        var el = null;
        try { el = document.elementFromPoint(clientX, clientY); } catch (e) {}
        var node = el;
        while (node && node !== document.body && node !== document.documentElement) {
          var st = null;
          try { st = window.getComputedStyle(node); } catch (e2) {}
          if (st) {
            var canY = isY(node, st);
            var canX = isX(node, st);
            if (canY || canX) return apply(node, canY, canX);
          }
          node = node.parentElement;
        }
        var drawer = document.getElementById('controlsDrawer');
        if (drawer && drawer.classList.contains('open')) {
          try {
            var dst = window.getComputedStyle(drawer);
            var dY = isY(drawer, dst);
            var dX = isX(drawer, dst);
            if (dY || dX) return apply(drawer, dY, dX);
          } catch (e3) {}
        }
        var se = document.scrollingElement || document.documentElement;
        if (!se) return false;
        var sst = null;
        try { sst = window.getComputedStyle(se); } catch (e4) {}
        if (!sst) return false;
        var sY = isY(se, sst);
        var sX = isX(se, sst);
        if (sY || sX) return apply(se, sY, sX);
        return false;
      };
    })();
    """
}
