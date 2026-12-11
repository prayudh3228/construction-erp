import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { resetApiActivity } from './api/client';
import { demoProjectsSource, setProjectsSource } from './data/projects';
import { resetFakeAudit } from './test/fake-audit';
import { resetFakeAuth } from './test/fake-auth';
import { resetFakeBranding } from './test/fake-branding';
import { resetFakeDocuments } from './test/fake-documents';
import { resetFakeEstimates } from './test/fake-estimates';
import { resetFakeIndents } from './test/fake-indents';
import { resetFakeMaterials } from './test/fake-materials';
import { resetFakeRfqs } from './test/fake-rfqs';
import { resetFakeIntakes } from './test/fake-intakes';
import { resetFakeParties } from './test/fake-parties';
import { resetFakePurchaseOrders } from './test/fake-purchase-orders';
import { resetFakeProjectMaster } from './test/fake-project-master';
import { resetFakeRoles } from './test/fake-roles';
import { resetFakeSchedule } from './test/fake-schedule';
import { resetFakeSettings } from './test/fake-settings';
import { resetFakeUsers } from './test/fake-users';

// jsdom lacks a few browser APIs that Radix UI and cmdk call.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;

// The full suite runs files in parallel; give async queries room on a busy machine.
configure({ asyncUtilTimeout: 3000 });

// Every test starts signed out against an in-memory fake API (never the network).
beforeEach(() => {
  resetFakeAuth();
  resetFakeUsers();
  resetFakeRoles();
  resetFakeSettings();
  resetFakeAudit();
  resetFakeBranding();
  resetFakeProjectMaster();
  resetFakeParties();
  resetFakeIntakes();
  resetFakeDocuments();
  resetFakeEstimates();
  resetFakeSchedule();
  resetFakeIndents();
  resetFakeMaterials();
  resetFakeRfqs();
  resetFakePurchaseOrders();
  resetApiActivity();
  setProjectsSource(demoProjectsSource);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  window.sessionStorage.clear();
  setProjectsSource(demoProjectsSource);
});

// pdfjs-dist (Phase 18) pulls in @napi-rs/canvas, which jsdom then uses for <canvas>. axe-core's
// icon-ligature check draws text on a canvas when one works, and without real fonts it misreads
// ordinary labels (label-content-name-mismatch). Keep the canvas-less behaviour these tests were
// written against; no unit test draws on a canvas.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;
