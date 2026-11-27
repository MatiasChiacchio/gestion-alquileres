import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// Polyfill mínimo para <dialog> en jsdom (showModal / close nativos).
if (typeof HTMLDialogElement !== 'undefined') {
  if (!Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'open')) {
    Object.defineProperty(HTMLDialogElement.prototype, 'open', {
      get() {
        return this.hasAttribute('open');
      },
      set(valor) {
        if (valor) this.setAttribute('open', '');
        else this.removeAttribute('open');
      },
      configurable: true,
    });
  }
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(valorRetorno) {
      if (valorRetorno !== undefined) {
        this.returnValue = valorRetorno;
      }
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}
