import { connectedFrontier } from './connected.mjs';

self.onmessage = ({ data }) => {
  try {
    const result = connectedFrontier(data.summary, {
      onProgress: (progress) => self.postMessage({ id: data.id, progress })
    });
    self.postMessage({ id: data.id, result });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
