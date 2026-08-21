import axios from 'axios';
import type { IndicatorDefinition, IndicatorSummary, IndicatorWriteInput } from '../types';

const headers = (token: string | null | undefined) => token ? ({ Authorization: `Bearer ${token}` }) : {};

export const listIndicators = async (token: string | null | undefined, query = ''): Promise<IndicatorSummary[]> => {
  try {
    const response = await axios.get<{ items: IndicatorSummary[] }>('/api/indicators', {
      headers: headers(token), params: { q: query, limit: 10 }
    });
    return response.data.items;
  } catch (error) {
    // The list endpoint uses 404 as an empty-library compatibility response in
    // older deployments. Detail routes still preserve their normal 404 error.
    if (axios.isAxiosError(error) && error.response?.status === 404) return [];
    throw error;
  }
};

export const getIndicator = async (token: string | null | undefined, id: string, markLoaded = false): Promise<IndicatorDefinition> => {
  const response = await axios.get<IndicatorDefinition>(`/api/indicators/${encodeURIComponent(id)}`, {
    headers: headers(token), params: { markLoaded }
  });
  return response.data;
};

export const createIndicator = async (token: string | null | undefined, value: IndicatorWriteInput): Promise<IndicatorDefinition> => {
  const response = await axios.post<IndicatorDefinition>('/api/indicators', value, { headers: headers(token) });
  return response.data;
};

export const updateIndicator = async (token: string | null | undefined, id: string, revision: number, value: IndicatorWriteInput): Promise<IndicatorDefinition> => {
  const response = await axios.put<IndicatorDefinition>(`/api/indicators/${encodeURIComponent(id)}`, value, {
    headers: { ...headers(token), 'If-Match': String(revision) }
  });
  return response.data;
};

export const deleteIndicator = async (token: string | null | undefined, id: string): Promise<void> => {
  await axios.delete(`/api/indicators/${encodeURIComponent(id)}`, { headers: headers(token) });
};
