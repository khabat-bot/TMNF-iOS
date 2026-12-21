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
    })();
    """
}
