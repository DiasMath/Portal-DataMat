'use client';

import { useEffect, useCallback, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSqlWorkbench } from '@/contexts/SqlWorkbenchContext';
import { Sidebar } from './Sidebar/Sidebar';
import type { QueryTab } from '@/types/sql-workbench';
import { ResultsPanel } from './Results/ResultsPanel';
import { QueryTabs } from './Editor/QueryTabs';
import { SplitPane } from './SplitPane';
import { ShortcutSettings } from './Settings/ShortcutSettings';
import { DEFAULT_SHORTCUTS, loadShortcuts, matchesShortcut, type ShortcutAction } from './shortcuts';
import { QueryVariablesDialog } from './QueryVariablesDialog';
import styles from './WorkbenchScrollbars.module.css';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { extractVariables, substituteVariables } from '@/lib/sql/query-variables';
import { toast } from 'sonner';

import {
  Play,
  PlayCircle,
  CheckCircle,
  RotateCcw,
  HelpCircle,
  Wand2,
  Save,
  Trash2,
  Settings,
  Square,
  Loader2,
  ZoomIn,
  ZoomOut,
  Eye,
  PanelLeft,
  X,
} from 'lucide-react';

const editorLoading = () => <div className="h-full w-full animate-pulse bg-muted/20" aria-label="Carregando editor SQL" />;
const QueryEditor = dynamic(() => import('./Editor/QueryEditor').then((module) => module.QueryEditor), { ssr: false, loading: editorLoading });
const TableCreatorPanel = dynamic(() => import('./TableCreatorPanel').then((module) => module.TableCreatorPanel), { ssr: false, loading: editorLoading });
const ViewCreatorPanel = dynamic(() => import('./ViewCreatorPanel').then((module) => module.ViewCreatorPanel), { ssr: false, loading: editorLoading });
const RoutineCreatorPanel = dynamic(() => import('./RoutineCreatorPanel').then((module) => module.RoutineCreatorPanel), { ssr: false, loading: editorLoading });

type LivePreview = {
  endpoints: { dataset: string; path: string; pagination: string; max_pages: number; cached: boolean; saved_pages: number; http_parameters: string[]; missing_required: string[] }[];
  child_tables: string[];
  max_pages: number;
  max_http_attempts: number;
  reuse_requested: boolean;
  limit_pushdown: number | null;
};

export function SqlWorkbench() {
  const {
    state,
    dispatch,
    newTab,
    toggleSidebar,
    executeQuery,
    activeTab,
    enableSplitHorizontal,
    enableSplitVertical,
    disableSplit,
    formatSql,
    saveQuery,
    getSelectedSql,
    cancelQuery,
  } = useSqlWorkbench();
  const containerRef = useRef<HTMLDivElement>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [mobileSourcesOpen, setMobileSourcesOpen] = useState(false);

  useEffect(() => {
    if (!mobileSourcesOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileSourcesOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [mobileSourcesOpen]);
  const [showReuseInfo, setShowReuseInfo] = useState(false);
  const [reuseLiveData, setReuseLiveData] = useState(true);
  const [browserLive, setBrowserLive] = useState(false);
  const [showLimits, setShowLimits] = useState(false);
  const [gridRows, setGridRows] = useState(5000);
  const [maxPages, setMaxPages] = useState(100000);
  const [showLivePreview, setShowLivePreview] = useState(false);
  const [livePreview, setLivePreview] = useState<LivePreview | null>(null);
  const [livePreviewError, setLivePreviewError] = useState('');
  const [livePreviewBusy, setLivePreviewBusy] = useState(false);

  const FONT_SIZE_STORAGE_KEY = 'sql_workbench_font_size';
  const MIN_FONT_SIZE = 10;
  const MAX_FONT_SIZE = 24;
  const [fontSize, setFontSize] = useState(14);

  useEffect(() => {
    const saved = localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    if (saved) {
      const parsed = parseInt(saved, 10);
      if (!isNaN(parsed)) setFontSize(parsed);
    }
  }, []);

  useEffect(() => {
    setReuseLiveData(sessionStorage.getItem('live-api-reuse') !== 'false');
    setBrowserLive(localStorage.getItem('live-api-browser') === 'true');
    const rows = Number(localStorage.getItem('live-api-grid-rows'));
    const pages = Number(localStorage.getItem('live-api-max-pages'));
    if (rows > 0) setGridRows(rows);
    if (pages > 0) setMaxPages(pages);
  }, []);

  const adjustFontSize = (delta: number) => {
    setFontSize((prev) => {
      const next = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, prev + delta));
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(next));
      return next;
    });
  };
  const [shortcuts, setShortcuts] = useState<Record<ShortcutAction, string>>(DEFAULT_SHORTCUTS);

  useEffect(() => {
    setShortcuts(loadShortcuts());
  }, []);

  // Confirmação antes de recarregar/fechar a página — sempre, não só com
  // query não salva: fechar a aba derruba a conexão MySQL (o pool do
  // servidor não sabe que você "só" recarregou), então mesmo sem edição
  // pendente você teria que reconectar. O texto da mensagem é definido
  // pelo navegador (não é customizável por segurança), mas o diálogo
  // nativo "Sair do site?" já cobre o caso.
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const handleExecute = () => {
    if (!activeTab?.connectionId && !state.activeConnectionId) {
      toast.error('Selecione uma conexão na barra lateral');
      return;
    }
    if (!activeTab?.sql.trim()) {
      toast.error('Digite uma query para executar');
      return;
    }
    // Se houver texto selecionado no editor, roda só o trecho selecionado
    // — igual ao que o Ctrl+Enter já fazia, mas antes o botão "Executar"
    // ignorava a seleção e sempre rodava a aba inteira.
    const selected = getSelectedSql(activeTab.id);
    runWithVariables(selected || activeTab.sql);
  };

  const handleLivePreview = async () => {
    const connectionId = activeTab?.connectionId || state.activeConnectionId;
    const sql = activeTab ? getSelectedSql(activeTab.id) || activeTab.sql : '';
    if (!connectionId?.startsWith('api:') || !sql.trim()) return;
    setLivePreview(null);
    setLivePreviewError('');
    setShowLivePreview(true);
    setLivePreviewBusy(true);
    try {
      const response = await fetch(`/api/sql/live/sources/${connectionId.slice(4)}/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, parameters: activeTab?.liveParameters || {}, reuse: sessionStorage.getItem('live-api-reuse') !== 'false' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || 'Não foi possível calcular a prévia');
      setLivePreview(data as LivePreview);
    } catch (error) {
      setLivePreviewError(error instanceof Error ? error.message : 'Não foi possível calcular a prévia');
    } finally {
      setLivePreviewBusy(false);
    }
  };

  // Variáveis de query (`:nome_da_variavel`, preenchidas antes de
  // executar). Os últimos valores digitados ficam salvos no localStorage
  // pra não precisar redigitar a mesma data/id toda vez que roda de novo.
  const VARIABLES_STORAGE_KEY = 'sql_workbench_variable_defaults';
  const [pendingExecution, setPendingExecution] = useState<{ sql: string; refresh: boolean } | null>(null);
  const [variableDefaults, setVariableDefaults] = useState<Record<string, string>>({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VARIABLES_STORAGE_KEY);
      if (saved) setVariableDefaults(JSON.parse(saved));
    } catch { /* ignore */ }
  }, []);

  const runWithVariables = (sql: string, refresh = false) => {
    const vars = extractVariables(sql);
    if (vars.length === 0) {
      executeQuery(sql, refresh ? { liveReuse: false } : undefined);
      return;
    }
    setPendingExecution({ sql, refresh });
  };

  const handleRefreshLiveData = () => {
    if (!activeTab?.connectionId.startsWith('api:') || !activeTab.sql.trim()) {
      toast.error('Abra uma consulta de API para atualizar os dados');
      return;
    }
    runWithVariables(getSelectedSql(activeTab.id) || activeTab.sql, true);
  };

  const handleVariablesSubmit = (values: Record<string, string>) => {
    if (!pendingExecution) return;
    const updatedDefaults = { ...variableDefaults, ...values };
    setVariableDefaults(updatedDefaults);
    try {
      localStorage.setItem(VARIABLES_STORAGE_KEY, JSON.stringify(updatedDefaults));
    } catch { /* ignore */ }
    const finalSql = substituteVariables(pendingExecution.sql, values);
    setPendingExecution(null);
    executeQuery(finalSql, pendingExecution.refresh ? { liveReuse: false } : undefined);
  };

  const executeTransaction = (command: 'BEGIN' | 'COMMIT' | 'ROLLBACK') => {
    if (activeTab?.connectionId.startsWith('api:')) {
      toast.error('Transações não são suportadas no Live SQL');
      return;
    }
    if (!state.activeConnectionId) {
      toast.error('Selecione uma conexão');
      return;
    }
    executeQuery(command === 'BEGIN' ? 'START TRANSACTION' : command);
    toast.success(command === 'BEGIN' ? 'Transação iniciada' : command === 'COMMIT' ? 'Transação confirmada' : 'Transação revertida');
  };

  const handleExplain = () => {
    if (!state.activeConnectionId) {
      toast.error('Selecione uma conexão');
      return;
    }
    if (!activeTab?.sql.trim()) {
      toast.error('Digite uma query para explicar');
      return;
    }
    runWithVariables(`EXPLAIN ${activeTab.sql}`);
  };

  const handleClear = () => {
    if (!state.activeTabId) return;
    dispatch({
      type: 'UPDATE_TAB',
      payload: {
        id: state.activeTabId,
        updates: { sql: '', isDirty: false },
      },
    });
  };

  const handleSave = async () => {
    const id = await saveQuery();
    if (id) toast.success('Query salva com sucesso!');
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Enquanto o diálogo de Configurações está aberto, os atalhos
      // globais ficam desligados — sem isso, tentar capturar uma tecla
      // já usada por outro atalho (pra reatribuir) fazia esse handler
      // "roubar" o evento antes dele chegar no listener de captura do
      // ShortcutSettings (via stopPropagation), e a nova tecla nunca
      // era salva — parecia que "não estava salvando", mas na real nem
      // chegava a capturar.
      if (showSettings) return;

      if (matchesShortcut(e, shortcuts.newTab)) {
        e.preventDefault();
        newTab();
      }

      if (matchesShortcut(e, shortcuts.toggleSidebar)) {
        e.preventDefault();
        toggleSidebar();
      }

      if (matchesShortcut(e, shortcuts.toggleResults)) {
        e.preventDefault();
        dispatch({ type: 'SET_RESULTS_COLLAPSED', payload: !state.resultsCollapsed });
      }

      if (matchesShortcut(e, shortcuts.closeTab)) {
        e.preventDefault();
        e.stopPropagation();
        if (state.activeTabId) {
          dispatch({ type: 'REMOVE_TAB', payload: state.activeTabId });
        }
      }

      if (matchesShortcut(e, shortcuts.splitHorizontal)) {
        e.preventDefault();
        if (state.splitMode === 'horizontal') {
          disableSplit();
        } else {
          enableSplitHorizontal();
        }
      }

      if (matchesShortcut(e, shortcuts.splitVertical)) {
        e.preventDefault();
        if (state.splitMode === 'vertical') {
          disableSplit();
        } else {
          enableSplitVertical();
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'Tab') {
        e.preventDefault();
        if (state.splitMode !== 'none' && state.secondaryTabId && state.tabs.length > 1) {
          const currentIdx = state.tabs.findIndex(t => t.id === state.activeTabId);
          const nextIdx = e.shiftKey
            ? (currentIdx - 1 + state.tabs.length) % state.tabs.length
            : (currentIdx + 1) % state.tabs.length;
          dispatch({ type: 'SET_ACTIVE_TAB', payload: state.tabs[nextIdx].id });
        }
      }

      if (matchesShortcut(e, shortcuts.formatSql)) {
        e.preventDefault();
        formatSql();
      }

      if (matchesShortcut(e, shortcuts.toggleHighlight)) {
        e.preventDefault();
        dispatch({ type: 'TOGGLE_HIGHLIGHT' });
      }

      if (matchesShortcut(e, shortcuts.saveQuery)) {
        e.preventDefault();
        handleSave();
      }

      // Executar também funciona com o foco fora do editor (o Ctrl+Enter
      // "local" do Monaco só dispara com o cursor dentro dele). Damos
      // stopPropagation pra evitar que o comando do próprio Monaco também
      // dispare quando o foco estiver no editor — sem isso, executaria a
      // query duas vezes.
      if (matchesShortcut(e, shortcuts.executeQuery)) {
        e.preventDefault();
        e.stopPropagation();
        handleExecute();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [newTab, toggleSidebar, formatSql, state.activeTabId, state.activeConnectionId, state.resultsCollapsed, state.splitMode, state.secondaryTabId, state.tabs, dispatch, enableSplitHorizontal, enableSplitVertical, disableSplit, shortcuts, showSettings]);

  const handleSidebarResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();

    const startX = e.clientX;
    const startWidth = state.sidebarWidth;

    const handleMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      dispatch({ type: 'SET_SIDEBAR_WIDTH', payload: startWidth + delta });
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [state.sidebarWidth, dispatch]);

  const handleResultsResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();

    const startY = e.clientY;
    const startHeight = state.resultsHeight;

    const handleMouseMove = (e: MouseEvent) => {
      const delta = startY - e.clientY;
      dispatch({ type: 'SET_RESULTS_HEIGHT', payload: startHeight + delta });
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [state.resultsHeight, dispatch]);

  const editorHeight = state.resultsCollapsed
    ? 'calc(100dvh - 64px)'
    : `calc(100dvh - 64px - ${state.resultsHeight}px - 4px)`;

  const renderTabContent = (tab: QueryTab) => {
    switch (tab.kind) {
      case 'table-editor':
        return <TableCreatorPanel key={tab.id} tabId={tab.id} />;
      case 'view-editor':
        return <ViewCreatorPanel key={tab.id} tabId={tab.id} />;
      case 'procedure-editor':
        return <RoutineCreatorPanel key={tab.id} tabId={tab.id} kind="PROCEDURE" />;
      case 'function-editor':
        return <RoutineCreatorPanel key={tab.id} tabId={tab.id} kind="FUNCTION" />;
      default:
        return <QueryEditor key={tab.id} tabId={tab.id} sql={tab.sql} connectionId={tab.connectionId} fontSize={fontSize} />;
    }
  };

  const renderEditor = (tabId: string | null) => {
    if (!tabId) return null;
    const tab = state.tabs.find(t => t.id === tabId);
    if (!tab) return null;
    return renderTabContent(tab);
  };

  const renderSplitEditors = () => {
    if (state.splitMode === 'none' || !state.activeTabId) {
      return (
        <div
          className="flex-1 overflow-hidden"
          style={{ height: editorHeight }}
        >
          {activeTab ? (
            renderTabContent(activeTab)
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground">
              Nenhuma aba aberta. Pressione Ctrl+Alt+Shift+N para criar uma nova.
            </div>
          )}
        </div>
      );
    }

    const primary = renderEditor(state.activeTabId);
    const secondary = state.secondaryTabId ? renderEditor(state.secondaryTabId) : null;

    const editorPaneStyle = { height: editorHeight, overflow: 'hidden' };

    if (state.splitMode === 'horizontal') {
      return (
        <SplitPane
          direction="horizontal"
          initialSize={state.splitSize}
          left={<div style={editorPaneStyle}>{primary}</div>}
          right={<div style={editorPaneStyle}>{secondary || <div className="flex items-center justify-center h-full text-muted-foreground">Selecione uma aba secundária</div>}</div>}
        />
      );
    } else {
      return (
        <SplitPane
          direction="vertical"
          initialSize={state.splitSize}
          left={<div style={editorPaneStyle}>{primary}</div>}
          right={<div style={editorPaneStyle}>{secondary || <div className="flex items-center justify-center h-full text-muted-foreground">Selecione uma aba secundária</div>}</div>}
        />
      );
    }
  };

  return (
    <div className={`${styles.workbench} mt-[64px] flex h-[calc(100dvh-64px)] flex-col bg-background`}>
      <div className="flex min-w-0 flex-1 overflow-y-hidden">
        {mobileSourcesOpen && (
          <button
            type="button"
            aria-label="Fechar fontes e conexões"
            className="fixed inset-x-0 bottom-0 top-16 z-20 bg-black/60 md:hidden"
            onClick={() => setMobileSourcesOpen(false)}
          />
        )}
          <>
            <div
              style={{ width: state.sidebarCollapsed ? 40 : state.sidebarWidth, maxWidth: 'calc(100vw - 2rem)' }}
              className={`${mobileSourcesOpen ? 'flex' : 'hidden'} fixed bottom-0 left-0 top-16 z-30 flex-col overflow-hidden border-r border-border bg-card shadow-2xl md:static md:z-auto md:flex md:flex-shrink-0 md:shadow-none transition-all duration-200`}
            >
              <div className="flex h-11 flex-shrink-0 items-center justify-between border-b border-border px-3 text-sm font-medium md:hidden">
                Fontes e conexões
                <button type="button" aria-label="Fechar fontes e conexões" onClick={() => setMobileSourcesOpen(false)} className="rounded p-2 hover:bg-accent"><X className="size-4" /></button>
              </div>
              <div className="min-h-0 flex-1"><Sidebar /></div>
            </div>
            <div
              className="hidden w-1 bg-border hover:bg-primary/50 cursor-col-resize flex-shrink-0 transition-colors md:block"
              onMouseDown={handleSidebarResizeStart}
            />
          </>

        <div className="flex min-w-0 flex-1 flex-col overflow-y-hidden" ref={containerRef}>
          <div className="border-b border-border bg-card">
            <div className="border-b border-border px-2 py-1 md:hidden">
              <button
                type="button"
                aria-label="Abrir fontes e conexões"
                aria-expanded={mobileSourcesOpen}
                onClick={() => {
                  if (state.sidebarCollapsed) toggleSidebar();
                  setMobileSourcesOpen(true);
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded px-2 text-sm font-medium hover:bg-accent"
              >
                <PanelLeft className="size-4" /> Fontes e conexões
              </button>
            </div>
            <div className="px-2 py-1">
              <QueryTabs />
            </div>
            <div className="flex items-center gap-1 px-2 py-1 border-t border-border flex-wrap">
              <span className="text-xs text-muted-foreground px-1">{activeTab?.connectionId.startsWith('api:') ? 'DuckDB · API REST' : 'MySQL'}</span>
              {activeTab?.connectionId.startsWith('api:') && <div className="flex items-center gap-1 px-1 text-xs text-muted-foreground"><label className="flex items-center gap-1"><input type="checkbox" checked={reuseLiveData} onChange={(e) => { setReuseLiveData(e.target.checked); sessionStorage.setItem('live-api-reuse', String(e.target.checked)); }} />Reutilizar dados salvos</label><button type="button" onClick={() => setShowReuseInfo(true)} aria-label="O que significa reutilizar dados salvos?" className="rounded p-0.5 hover:bg-accent"><HelpCircle className="h-3.5 w-3.5" /></button></div>}
              {activeTab?.connectionId.startsWith('api:') && <label className="flex items-center gap-1 px-1 text-xs text-muted-foreground" title="Coleta cada página da API pelo backend e executa o SQL no seu navegador"><input type="checkbox" checked={browserLive} onChange={(e) => { setBrowserLive(e.target.checked); localStorage.setItem('live-api-browser', String(e.target.checked)); }} />Executar no navegador</label>}
              {activeTab?.connectionId.startsWith('api:') && browserLive && <button type="button" onClick={() => setShowLimits(true)} className="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent">Limites</button>}
              {state.isExecuting ? (
                <button
                  onClick={cancelQuery}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-destructive text-destructive-foreground rounded hover:bg-destructive/90 transition-colors text-sm font-medium"
                  title="Cancelar execução (mata a query no servidor)"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Cancelar
                  <span className={styles.executeSpinner} aria-hidden="true" />
                </button>
              ) : (
                <button
                  onClick={handleExecute}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground rounded hover:bg-primary/90 transition-colors text-sm font-medium"
                  title="Executar (Ctrl+Enter) — roda só o trecho selecionado, se houver"
                >
                  <Play className="h-3.5 w-3.5" />
                  Executar
                </button>
              )}

              {activeTab?.connectionId.startsWith('api:') && !state.isExecuting && <button
                type="button" onClick={handleRefreshLiveData}
                className="flex items-center gap-1.5 rounded px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                title="Buscar novamente todas as páginas usadas por esta consulta"
              ><RotateCcw className="h-3.5 w-3.5" />Atualizar dados</button>}

              {activeTab?.connectionId.startsWith('api:') && <button
                type="button" onClick={handleLivePreview} disabled={state.isExecuting}
                className="flex items-center gap-1.5 rounded px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                title="Mostrar endpoints e limite de chamadas antes de executar"
              ><Eye className="h-3.5 w-3.5" />Prévia de chamadas</button>}

              <button
                onClick={() => executeTransaction('BEGIN')}
                className="p-1.5 hover:bg-accent rounded transition-colors"
                title="Iniciar transação (BEGIN)"
              >
                <PlayCircle className="h-4 w-4 text-blue-500" />
              </button>
              <button
                onClick={() => executeTransaction('COMMIT')}
                className="p-1.5 hover:bg-accent rounded transition-colors"
                title="Confirmar transação (COMMIT)"
              >
                <CheckCircle className="h-4 w-4 text-green-500" />
              </button>
              <button
                onClick={() => executeTransaction('ROLLBACK')}
                className="p-1.5 hover:bg-accent rounded transition-colors"
                title="Reverter transação (ROLLBACK)"
              >
                <RotateCcw className="h-4 w-4 text-orange-500" />
              </button>
              <button
                onClick={handleExplain}
                className="p-1.5 hover:bg-accent rounded transition-colors"
                title="Explicar query (EXPLAIN)"
              >
                <HelpCircle className="h-4 w-4 text-purple-500" />
              </button>

              <div className="w-px h-5 bg-border mx-1" />

              <button
                onClick={formatSql}
                className="flex items-center gap-1 px-2 py-1 hover:bg-accent rounded text-sm text-muted-foreground hover:text-foreground transition-colors"
                title="Formatar SQL (Ctrl+Shift+F)"
              >
                <Wand2 className="h-4 w-4" />
                <span>Formatar</span>
              </button>
              <button
                onClick={handleSave}
                className="flex items-center gap-1 px-2 py-1 hover:bg-accent rounded text-sm text-muted-foreground hover:text-foreground transition-colors"
                title="Salvar query (Ctrl+S)"
              >
                <Save className="h-4 w-4" />
                <span>Salvar</span>
              </button>
              <button
                onClick={handleClear}
                className="flex items-center gap-1 px-2 py-1 hover:bg-accent rounded text-sm text-muted-foreground hover:text-foreground transition-colors"
                title="Limpar editor"
              >
                <Trash2 className="h-4 w-4" />
                <span>Limpar</span>
              </button>

              <div className="w-px h-5 bg-border mx-1" />

              <button
                onClick={() => adjustFontSize(-1)}
                disabled={fontSize <= MIN_FONT_SIZE}
                className="p-1.5 hover:bg-accent rounded transition-colors disabled:opacity-30 disabled:pointer-events-none"
                title="Diminuir fonte do editor"
              >
                <ZoomOut className="h-4 w-4 text-muted-foreground" />
              </button>
              <span className="text-xs text-muted-foreground w-6 text-center select-none">{fontSize}</span>
              <button
                onClick={() => adjustFontSize(1)}
                disabled={fontSize >= MAX_FONT_SIZE}
                className="p-1.5 hover:bg-accent rounded transition-colors disabled:opacity-30 disabled:pointer-events-none"
                title="Aumentar fonte do editor"
              >
                <ZoomIn className="h-4 w-4 text-muted-foreground" />
              </button>

              <div className="w-px h-5 bg-border mx-1" />

              <button
                onClick={() => setShowSettings(true)}
                className="flex items-center gap-1 px-2 py-1 hover:bg-accent rounded text-sm text-muted-foreground hover:text-foreground transition-colors"
                title="Configurações"
              >
                <Settings className="h-4 w-4" />
                <span>Config</span>
              </button>
            </div>
          </div>

          {renderSplitEditors()}

          <div
            className="h-1 bg-border hover:bg-primary/50 cursor-row-resize flex-shrink-0 transition-colors"
            onMouseDown={handleResultsResizeStart}
          />

          {state.resultsCollapsed ? null : (
            <div
              className="flex-shrink-0 border-t border-border overflow-hidden"
              style={{ height: state.resultsHeight }}
            >
              <ResultsPanel />
            </div>
          )}
        </div>
      </div>

      <ShortcutSettings
        open={showSettings}
        onOpenChange={(open) => {
          setShowSettings(open);
          if (!open) setShortcuts(loadShortcuts());
        }}
      />

      <QueryVariablesDialog
        open={!!pendingExecution}
        variables={pendingExecution ? extractVariables(pendingExecution.sql) : []}
        defaults={variableDefaults}
        onCancel={() => setPendingExecution(null)}
        onSubmit={handleVariablesSubmit}
      />
      <Dialog open={showLimits} onOpenChange={setShowLimits}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Limites da execução no navegador</DialogTitle><DialogDescription>As agregações SQL usam todas as páginas coletadas. O limite do grid controla apenas quantas linhas aparecem na tela.</DialogDescription></DialogHeader>
          <div className="space-y-3 text-sm">
            <label className="flex items-center justify-between gap-3">Páginas por endpoint<input aria-label="Páginas por endpoint" type="number" min={1} max={100000} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} className="w-28 rounded border border-border bg-background px-2 py-1" /></label>
            <label className="flex items-center justify-between gap-3">Linhas no grid<input aria-label="Linhas no grid" type="number" min={1} max={50000} value={gridRows} onChange={(e) => setGridRows(Number(e.target.value))} className="w-28 rounded border border-border bg-background px-2 py-1" /></label>
            <p className="text-xs text-muted-foreground">A API externa ainda pode impor suas próprias cotas. Consultas grandes podem consumir bastante memória do seu navegador.</p>
            <button type="button" onClick={() => { const pages = Math.max(1, Math.min(100000, Math.floor(maxPages) || 100000)); const rows = Math.max(1, Math.min(50000, Math.floor(gridRows) || 5000)); setMaxPages(pages); setGridRows(rows); localStorage.setItem('live-api-max-pages', String(pages)); localStorage.setItem('live-api-grid-rows', String(rows)); setShowLimits(false); }} className="rounded bg-primary px-3 py-1.5 text-primary-foreground">Salvar limites</button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={showReuseInfo} onOpenChange={setShowReuseInfo}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Reutilizar dados salvos</DialogTitle><DialogDescription>Quando ativado, consultas sobre a mesma fonte e os mesmos parâmetros usam a coleta completa já salva, sem repetir os GETs.</DialogDescription></DialogHeader>
          <p className="text-sm text-muted-foreground">Fica ativado por padrão. Clique em “Atualizar dados” para fazer uma nova coleta, ou desative esta opção para atualizar em cada execução. Com “Executar no navegador”, o plano e a coleta completa ficam neste navegador por até 15 minutos e são apagados ao sair. No modo servidor, as páginas ficam no armazenamento configurado pelo backend e uma coleta interrompida pode continuar de onde parou. “Encerrar sessão” descarta os dados salvos dessa conexão.</p>
        </DialogContent>
      </Dialog>
      <Dialog open={showLivePreview} onOpenChange={setShowLivePreview}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Prévia de chamadas da API</DialogTitle><DialogDescription>Planejamento sem executar a consulta nem acessar a API externa.</DialogDescription></DialogHeader>
          {livePreviewBusy && <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Calculando...</p>}
          {livePreviewError && <p role="alert" className="text-sm text-destructive">{livePreviewError}</p>}
          {livePreview && <div className="space-y-3 text-sm">
            {livePreview.max_pages === 0
              ? <p>A consulta usará os dados salvos, sem novos GETs.</p>
              : <p>Teto de segurança: {livePreview.max_pages} página(s) HTTP e {livePreview.max_http_attempts} tentativa(s), incluindo novas tentativas por falha. A coleta para quando a API indicar o fim.</p>}
            {livePreview.endpoints.map((endpoint) => <div key={endpoint.dataset} className="rounded border border-border p-2">
              <div className="font-medium">GET {endpoint.path} → {endpoint.dataset}</div>
              <div className="text-muted-foreground">Paginação: {endpoint.pagination}{endpoint.cached ? '' : ` · teto de ${endpoint.max_pages} página(s)`}</div>
              {endpoint.cached && <div className="text-primary">Coleta completa salva: sem novos GETs.</div>}
              {!endpoint.cached && endpoint.saved_pages > 0 && <div className="text-primary">Coleta interrompida: {endpoint.saved_pages} página(s) já salva(s) para retomada.</div>}
              <div className="text-muted-foreground">Parâmetros enviados: {endpoint.http_parameters.join(', ') || 'nenhum'}</div>
              {endpoint.missing_required.length > 0 && <div className="text-amber-500">Preencher no WHERE: {endpoint.missing_required.join(', ')}</div>}
            </div>)}
            {livePreview.child_tables.length > 0 && <p>Tabelas filhas derivadas da mesma coleta: {livePreview.child_tables.join(', ')}.</p>}
            {livePreview.limit_pushdown && <p>LIMIT {livePreview.limit_pushdown}: a coleta pode parar após alcançar essa quantidade.</p>}
            {livePreview.reuse_requested && <p>Dados da sessão poderão evitar chamadas se os parâmetros coincidirem.</p>}
            <p className="text-xs text-muted-foreground">Outros filtros SQL são aplicados localmente após a coleta. A quantidade real de páginas depende da resposta da API.</p>
          </div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
