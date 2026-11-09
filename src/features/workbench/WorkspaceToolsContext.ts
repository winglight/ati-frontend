import { createContext, useContext } from 'react';
export type WorkspaceTool = 'accounts' | 'market' | 'notifications' | 'logs' | 'configuration' | 'ai' | 'user';
export const WorkspaceToolsContext = createContext<{ openTool: (tool: WorkspaceTool) => void }>({openTool: () => undefined});
export const useWorkspaceTools = () => useContext(WorkspaceToolsContext);
