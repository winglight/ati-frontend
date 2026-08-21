import axios from 'axios';
import { listIndicators } from './indicatorApi';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const originalAdapter = axios.defaults.adapter;
let requestedLimit: unknown;

axios.defaults.adapter = async (config) => {
  requestedLimit = config.params?.limit;
  return Promise.reject({
    isAxiosError: true,
    response: { status: 404, data: { detail: 'Not Found' }, headers: {}, config },
    config
  });
};

try {
  const items = await listIndicators(null);
  assert(items.length === 0, 'a 404 from the indicator list endpoint should be treated as an empty library');
  assert(requestedLimit === 10, 'indicator quick picker should request at most 10 definitions');
} finally {
  axios.defaults.adapter = originalAdapter;
}

console.log('indicator API empty-library compatibility tests passed');
