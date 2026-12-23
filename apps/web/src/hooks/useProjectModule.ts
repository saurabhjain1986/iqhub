import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { ProjectEnv, ProjectUrl, TestResult, TestRun } from '../types';

export function useProjectModule(
  teamId: string | undefined,
  projectId: string | undefined,
  moduleKey: 'content' | 'visual' | 'tag_audit' | 'accessibility' | 'security'
) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [teamName, setTeamName] = useState('Team');
  const [projectName, setProjectName] = useState('Project');
  const [envs, setEnvs] = useState<ProjectEnv[]>([]);
  const [urls, setUrls] = useState<ProjectUrl[]>([]);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [activeRun, setActiveRun] = useState<TestRun | null>(null);
  const [results, setResults] = useState<TestResult[]>([]);
  const [myRole, setMyRole] = useState<string>('member');
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const loadRunDetail = useCallback(async (runId: string) => {
    const detail = await api<{ run: TestRun; results: TestResult[] }>(`/api/runs/${runId}`);
    setActiveRun(detail.run);
    setResults(detail.results);
  }, []);

  const refresh = useCallback(
    async (selectRunId?: string) => {
      if (!teamId || !projectId) return;
      try {
        const [td, pd, rd] = await Promise.all([
          api<any>(`/api/teams/${teamId}`),
          api<any>(`/api/projects/${projectId}`),
          api<{ runs: TestRun[] }>(`/api/projects/${projectId}/runs?module=${moduleKey}`),
        ]);
        setTeamName(td.team.name);
        setProjectName(pd.project.name);
        setMyRole(pd.myRole);
        setEnvs(pd.environments);
        setUrls(pd.urls);
        setRuns(rd.runs);

        const targetId = selectRunId || searchParams.get('runId') || rd.runs[0]?.id;
        if (targetId) {
          await loadRunDetail(targetId);
        } else {
          setActiveRun(null);
          setResults([]);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load module data');
      } finally {
        setLoading(false);
      }
    },
    [teamId, projectId, moduleKey, loadRunDetail, searchParams]
  );

  useEffect(() => {
    refresh();
  }, [teamId, projectId, moduleKey]);

  // Subscribe to SSE live run progress events
  useEffect(() => {
    if (!projectId) return;
    const es = new EventSource(`/api/projects/${projectId}/events`);
    es.onmessage = (e) => {
      try {
        const evt = JSON.parse(e.data);
        if (evt.module !== moduleKey) return;
        if (evt.message) setStatusMsg(evt.message);
        setActiveRun((prev) =>
          prev && prev.id === evt.runId
            ? {
                ...prev,
                status: evt.status,
                progress_current: evt.progressCurrent,
                progress_total: evt.progressTotal,
              }
            : prev
        );
        if (evt.status === 'completed' || evt.status === 'failed') {
          setStatusMsg('');
          refresh(evt.runId);
        }
      } catch {
        // ignore parse errors
      }
    };
    return () => es.close();
  }, [projectId, moduleKey, refresh]);

  const selectRun = async (runId: string) => {
    setSearchParams({ runId });
    await loadRunDetail(runId);
  };

  const triggerRun = async (payload: {
    envId: string;
    baselineEnvId?: string | null;
    config?: Record<string, unknown>;
  }) => {
    if (!projectId) return null;
    setError('');
    const res = await api<{ id: string }>(`/api/projects/${projectId}/runs`, {
      method: 'POST',
      body: JSON.stringify({
        module: moduleKey,
        envId: payload.envId,
        baselineEnvId: payload.baselineEnvId || null,
        config: payload.config || {},
      }),
    });
    setSearchParams({ runId: res.id });
    await refresh(res.id);
    return res.id;
  };

  return {
    teamName,
    projectName,
    myRole,
    envs,
    urls,
    runs,
    activeRun,
    results,
    statusMsg,
    error,
    setError,
    loading,
    refresh,
    selectRun,
    triggerRun,
    loadRunDetail,
  };
}
