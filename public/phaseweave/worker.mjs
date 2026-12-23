import { sculpt } from './engine.mjs';

self.onmessage = ({ data }) => {
  try {
    const result = sculpt(data.input);
    self.postMessage({ id: data.id, result }, [result.reference.buffer, result.shaped.buffer]);
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
