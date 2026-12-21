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
        Backspace: 'Backspace', Delete: 'Delete'
      };
      var down = {};
      function make(type, code) {
        return new KeyboardEvent(type, {
          code: code,
          key: KEY[code] || code,
          bubbles: true,
          cancelable: true,
          repeat: false
        });
      }
      window.__tmnfTouch = {
        down: function (code) {
          if (down[code]) return;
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
