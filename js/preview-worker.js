// Works out the live preview off the page's own thread, so the live view keeps turning smoothly. See js/preview.js.
import { previewOf } from './preview.js';

self.onmessage = e => {
  const { id, look, opts } = e.data;
  try { self.postMessage({ id, preview: previewOf(look, opts) }); } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
