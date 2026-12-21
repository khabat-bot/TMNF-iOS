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
    })();
    """
}
