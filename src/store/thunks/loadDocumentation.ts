import { createAsyncThunk } from '@reduxjs/toolkit';
import type { RootState } from '@store/index';
import type { DocumentationAggregate } from '@services/documentationApi';
import { DocumentationApiError, fetchDocumentationAggregate } from '@services/documentationApi';

export const loadDocumentation = createAsyncThunk<DocumentationAggregate, void, { state: RootState; rejectValue: {status: number; message: string} }>(
  'documentation/load',
  async (_, thunkAPI) => {
    const state = thunkAPI.getState();
    const token = state.auth.token;
    try {return await fetchDocumentationAggregate(token);}
    catch (error) {if (error instanceof DocumentationApiError) return thunkAPI.rejectWithValue({status: error.status, message: error.message}); throw error;}
  }
);
