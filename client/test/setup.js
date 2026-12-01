import { vi } from 'vitest';

// jsdom is missing a few browser APIs that charts and scrolling use.
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
Element.prototype.scrollIntoView = () => {};
URL.createObjectURL = () => 'blob:test';

// Realtime is covered by the server tests; here we only care that screens render.
vi.mock('../src/socket.js', () => ({ useSocket: () => {}, connectSocket: () => ({ on() {}, off() {} }), disconnectSocket: () => {} }));
