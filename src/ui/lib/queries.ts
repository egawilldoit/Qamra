import {
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  skipToken,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import type {
  ActivityDto,
  ChatsDto,
  ConnectionDto,
  ContentDto,
  CreateDto,
  ItemDetailDto,
  ItemDto,
  ItemsDto,
  ListDto,
  OutcomeDto,
  OverviewDto,
  ProjectDetailDto,
  ProjectDto,
  ProjectLinkDto,
  ProjectsDto,
  PushConfigDto,
  PushSubscriptionDto,
  PushTestResultDto,
  QuestionDto,
  SettingsDto,
  TodayDto,
} from '../../shared/api'
import type { DeliveryState, ItemKind, ItemState, Provider } from '../../domain/types'
import {
  api,
  getSessionExpiredSnapshot,
  subscribeSessionExpired,
} from './api'
import { resumeActiveChats } from './bot-chat'

export type RevisionDto = { revision: number }
export type ConnectionsDto = { data: ConnectionDto[] }
export type ProjectLinksDto = { data: ProjectLinkDto[] }
export type RefreshConnectionDto = { nextEligibleAt: number }
export type ConnectDto = { authorizeUrl: string | null }
export type PurgeDto = { remaining: number; backupNote: string }

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: false,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
})

let clearedForExpiry = false
function clearOnExpiry(): void {
  if (clearedForExpiry) return
  clearedForExpiry = true
  queryClient.clear()
}
if (getSessionExpiredSnapshot()) clearOnExpiry()
subscribeSessionExpired(clearOnExpiry)

export function useSessionExpired(): boolean {
  return useSyncExternalStore(
    subscribeSessionExpired,
    getSessionExpiredSnapshot,
    () => false,
  )
}

export type ItemFilters = {
  view?: 'attention' | 'running' | 'pinned' | 'all'
  project?: string
  source?: Provider
  kind?: ItemKind
  state?: ItemState
  family?: '1'
  limit?: number
}

export type OutcomeFilters = {
  project?: string
  source?: Provider
  state?: ItemState
  delivery?: DeliveryState
  date?: string
  limit?: number
}

function cleanFilters(filters?: object): Record<string, string> {
  if (!filters) return {}
  const entries: Array<[string, string]> = []
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '') continue
    entries.push([key, String(value)])
  }
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return Object.fromEntries(entries)
}

function withQuery(
  path: string,
  params: Record<string, string>,
  extra?: Record<string, string | null | undefined>,
): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) search.set(key, value)
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, value)
      }
    }
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

export const queryKeys = {
  revision: ['revision'] as const,
  overview: ['overview'] as const,
  items: (filters: ItemFilters = {}) => ['items', cleanFilters(filters)] as const,
  item: (id: string) => ['item', id] as const,
  chats: ['chats'] as const,
  today: (date?: string) => ['today', date ?? null] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  outcomes: (filters: OutcomeFilters = {}) => ['outcomes', cleanFilters(filters)] as const,
  activity: (project?: string) =>
    ['activity', !project || project === 'all' ? 'all' : project] as const,
  connections: ['connections'] as const,
  projectLinks: ['project-links'] as const,
  settings: ['settings'] as const,
  push: ['push'] as const,
}

export function useOverview() {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.overview,
    queryFn: ({ signal }) => api<OverviewDto>('/api/overview', { signal }),
    enabled: !expired,
  })
}

export function useItems(filters: ItemFilters = {}) {
  const expired = useSessionExpired()
  const cleaned = cleanFilters(filters)
  return useInfiniteQuery({
    queryKey: queryKeys.items(filters),
    queryFn: ({ pageParam, signal }) =>
      api<ItemsDto>(
        withQuery('/api/items', cleaned, { cursor: pageParam }),
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !expired,
  })
}

export function useBots(): ItemDto[] {
  return useItems({ view: 'all', source: 'hermes', kind: 'bot' }).data?.pages.flatMap((page) => page.data) ?? []
}

/** What is new in the bots' chats. It asks Hermes itself, so an answer is known before the next sync. */
function useChats() {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.chats,
    queryFn: ({ signal }) => api<ChatsDto>('/api/chats', { signal }),
    enabled: !expired,
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  }).data
}

/** Tells whether the bot said something in a chat after the owner last looked. */
export function useUnread(id: string) {
  const chats = useChats()
  const bot = chats?.data.find((entry) => entry.id === id)
  const unread = (conversation: string, spoke: number) => !!chats && spoke > (bot?.seen[conversation] ?? chats.since)
  return { ready: !!bot, unread, any: Object.entries(bot?.spoke ?? {}).some(([name, spoke]) => unread(name, spoke)) }
}

export function markChatSeen(id: string, conversation: string, at: number) {
  void queryClient.cancelQueries({ queryKey: queryKeys.chats })
  queryClient.setQueryData<ChatsDto>(
    queryKeys.chats,
    (old) =>
      old && {
        ...old,
        data: old.data.map((bot) => (bot.id === id ? { ...bot, seen: { ...bot.seen, [conversation]: at } } : bot)),
      },
  )
  // If this fails, the next look at the server brings the mark back and it is tried again.
  api(`/api/items/${encodeURIComponent(id)}/chat/seen`, { method: 'PUT', body: { conversation, at } }).catch(() => undefined)
}

export function useItem(id: string | null | undefined) {
  const expired = useSessionExpired()
  const itemId = id ?? ''
  return useQuery({
    queryKey: queryKeys.item(itemId),
    queryFn: ({ signal }) =>
      api<ItemDetailDto>(`/api/items/${encodeURIComponent(itemId)}`, { signal }),
    enabled: !expired && itemId.length > 0,
  })
}

export function useToday(date?: string, enabled = true) {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.today(date),
    queryFn: ({ signal }) =>
      api<TodayDto>(withQuery('/api/today', {}, { date }), { signal }),
    enabled: enabled && !expired,
  })
}

export function useProjects() {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.projects,
    queryFn: ({ signal }) => api<ProjectsDto>('/api/projects', { signal }),
    enabled: !expired,
  })
}

export function useProject(id: string | null | undefined) {
  const expired = useSessionExpired()
  const projectId = id ?? ''
  return useQuery({
    queryKey: queryKeys.project(projectId),
    queryFn: ({ signal }) =>
      api<ProjectDetailDto>(`/api/projects/${encodeURIComponent(projectId)}`, { signal }),
    enabled: !expired && projectId.length > 0,
  })
}

export function useOutcomes(filters: OutcomeFilters = {}) {
  const expired = useSessionExpired()
  const cleaned = cleanFilters(filters)
  return useInfiniteQuery({
    queryKey: queryKeys.outcomes(filters),
    queryFn: ({ pageParam, signal }) =>
      api<ListDto<OutcomeDto>>(
        withQuery('/api/outcomes', cleaned, { cursor: pageParam }),
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !expired,
  })
}

export function useActivity(project?: string) {
  const expired = useSessionExpired()
  const projectParam = project && project !== 'all' ? project : undefined
  return useInfiniteQuery({
    queryKey: queryKeys.activity(project),
    queryFn: ({ pageParam, signal }) =>
      api<ActivityDto>(
        withQuery('/api/activity', {}, { project: projectParam, cursor: pageParam }),
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !expired,
  })
}

export function useConnections() {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.connections,
    queryFn: ({ signal }) => api<ConnectionsDto>('/api/connections', { signal }),
    enabled: !expired,
  })
}

export function useProjectLinks() {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.projectLinks,
    queryFn: ({ signal }) => api<ProjectLinksDto>('/api/project-links', { signal }),
    enabled: !expired,
  })
}

export function useSettings() {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => api<SettingsDto>('/api/settings', { signal }),
    enabled: !expired,
  })
}

export type PinVariables = { id: string; pinned: boolean }

function applyPinned(item: ItemDto, id: string, pinned: boolean): ItemDto {
  return item.id === id ? { ...item, pinned } : item
}

function applyPinnedToDetail(data: ItemDetailDto, id: string, pinned: boolean): ItemDetailDto {
  return {
    ...data,
    item: applyPinned(data.item, id, pinned),
    parent: data.parent ? applyPinned(data.parent, id, pinned) : null,
    children: data.children.map((item) => applyPinned(item, id, pinned)),
  }
}

function applyPinnedToOverview(data: OverviewDto, id: string, pinned: boolean): OverviewDto {
  return {
    ...data,
    attention: {
      ...data.attention,
      items: data.attention.items.map((item) => applyPinned(item, id, pinned)),
    },
    running: {
      ...data.running,
      items: data.running.items.map((item) => applyPinned(item, id, pinned)),
    },
    today: {
      ...data.today,
      items: data.today.items.map((row) =>
        row.item.id === id ? { ...row, item: { ...row.item, pinned } } : row,
      ),
    },
  }
}

function applyPinnedToToday(data: TodayDto, id: string, pinned: boolean): TodayDto {
  return {
    ...data,
    selections: data.selections.map((row) =>
      row.item.id === id ? { ...row, item: { ...row.item, pinned } } : row,
    ),
    suggestions: data.suggestions.map((item) => applyPinned(item, id, pinned)),
  }
}

function applyPinnedToProject(
  data: ProjectDetailDto,
  id: string,
  pinned: boolean,
): ProjectDetailDto {
  return {
    ...data,
    attention: data.attention.map((item) => applyPinned(item, id, pinned)),
    running: data.running.map((item) => applyPinned(item, id, pinned)),
    today: data.today.map((row) =>
      row.item.id === id ? { ...row, item: { ...row.item, pinned } } : row,
    ),
  }
}

type PinSnapshot = {
  items: Array<[QueryKey, InfiniteData<ListDto<ItemDto>> | undefined]>
  details: Array<[QueryKey, ItemDetailDto | undefined]>
  overviews: Array<[QueryKey, OverviewDto | undefined]>
  todays: Array<[QueryKey, TodayDto | undefined]>
  projects: Array<[QueryKey, ProjectDetailDto | undefined]>
}

export function usePin() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, pinned }: PinVariables) =>
      api<unknown>(`/api/pins/${encodeURIComponent(id)}`, {
        method: pinned ? 'PUT' : 'DELETE',
      }),
    onMutate: async ({ id, pinned }): Promise<PinSnapshot> => {
      await Promise.all([
        client.cancelQueries({ queryKey: ['items'] }),
        client.cancelQueries({ queryKey: ['item'] }),
        client.cancelQueries({ queryKey: ['overview'] }),
        client.cancelQueries({ queryKey: ['today'] }),
        client.cancelQueries({ queryKey: ['project'] }),
      ])
      const snapshot: PinSnapshot = {
        items: client.getQueriesData<InfiniteData<ListDto<ItemDto>>>({ queryKey: ['items'] }),
        details: client.getQueriesData<ItemDetailDto>({ queryKey: ['item'] }),
        overviews: client.getQueriesData<OverviewDto>({ queryKey: ['overview'] }),
        todays: client.getQueriesData<TodayDto>({ queryKey: ['today'] }),
        projects: client.getQueriesData<ProjectDetailDto>({ queryKey: ['project'] }),
      }
      for (const [key, data] of snapshot.items) {
        if (!data) continue
        client.setQueryData<InfiniteData<ListDto<ItemDto>>>(key, {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            data: page.data.map((item) => applyPinned(item, id, pinned)),
          })),
        })
      }
      for (const [key, data] of snapshot.details) {
        if (!data) continue
        client.setQueryData<ItemDetailDto>(key, applyPinnedToDetail(data, id, pinned))
      }
      for (const [key, data] of snapshot.overviews) {
        if (!data) continue
        client.setQueryData<OverviewDto>(key, applyPinnedToOverview(data, id, pinned))
      }
      for (const [key, data] of snapshot.todays) {
        if (!data) continue
        client.setQueryData<TodayDto>(key, applyPinnedToToday(data, id, pinned))
      }
      for (const [key, data] of snapshot.projects) {
        if (!data) continue
        client.setQueryData<ProjectDetailDto>(key, applyPinnedToProject(data, id, pinned))
      }
      return snapshot
    },
    onError: (_error, _variables, snapshot) => {
      if (!snapshot) return
      for (const [key, data] of snapshot.items) {
        if (data !== undefined) client.setQueryData(key, data)
      }
      for (const [key, data] of snapshot.details) {
        if (data !== undefined) client.setQueryData(key, data)
      }
      for (const [key, data] of snapshot.overviews) {
        if (data !== undefined) client.setQueryData(key, data)
      }
      for (const [key, data] of snapshot.todays) {
        if (data !== undefined) client.setQueryData(key, data)
      }
      for (const [key, data] of snapshot.projects) {
        if (data !== undefined) client.setQueryData(key, data)
      }
    },
    onSettled: (_data, _error, variables) => {
      void client.invalidateQueries({ queryKey: ['items'] })
      void client.invalidateQueries({ queryKey: queryKeys.item(variables.id) })
      void client.invalidateQueries({ queryKey: ['overview'] })
      void client.invalidateQueries({ queryKey: ['today'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project'] })
    },
  })
}

export type MarkReadVariables = { feed: string; seq: number }

export function useMarkRead() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: MarkReadVariables) =>
      api<unknown>('/api/read-position', { method: 'PUT', body: variables }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['activity'] })
    },
  })
}

export type CreateProjectVariables = { name: string }

export function useCreateProject() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: CreateProjectVariables) =>
      api<ProjectDto>('/api/projects', { method: 'POST', body: variables }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['native', 'analytics'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project-links'] })
    },
  })
}

export type UpdateProjectVariables = {
  id: string
  name?: string
  sortOrder?: number
  archived?: boolean
  revision: number
}

export function useUpdateProject() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateProjectVariables) =>
      api<ProjectDto>(`/api/projects/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body,
      }),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: ['native', 'analytics'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: queryKeys.project(variables.id) })
      void client.invalidateQueries({ queryKey: ['project-links'] })
      if (variables.name !== undefined || variables.archived !== undefined) {
        void client.invalidateQueries({ queryKey: ['overview'] })
        void client.invalidateQueries({ queryKey: ['items'] })
        void client.invalidateQueries({ queryKey: ['activity'] })
        void client.invalidateQueries({ queryKey: ['outcomes'] })
        void client.invalidateQueries({ queryKey: ['today'] })
      }
    },
  })
}

export type AssignLinkVariables = {
  id: string
  projectId: string | null
  revision: number
}

export function useAssignLink() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, projectId, revision }: AssignLinkVariables) =>
      api<ProjectLinkDto>(`/api/project-links/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: { projectId, revision },
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['project-links'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project'] })
      void client.invalidateQueries({ queryKey: ['overview'] })
      void client.invalidateQueries({ queryKey: ['items'] })
      void client.invalidateQueries({ queryKey: ['activity'] })
      void client.invalidateQueries({ queryKey: ['outcomes'] })
      void client.invalidateQueries({ queryKey: ['today'] })
    },
  })
}

export type AssignItemProjectVariables = {
  id: string
  projectId: string | null
  inherit?: boolean
}

export function useAssignItemProject() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, projectId, inherit }: AssignItemProjectVariables) =>
      api<unknown>(`/api/items/${encodeURIComponent(id)}/project`, {
        method: 'PUT',
        body: { projectId, inherit },
      }),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: ['native', 'analytics'] })
      void client.invalidateQueries({ queryKey: queryKeys.item(variables.id) })
      void client.invalidateQueries({ queryKey: ['items'] })
      void client.invalidateQueries({ queryKey: ['overview'] })
      void client.invalidateQueries({ queryKey: ['projects'] })
      void client.invalidateQueries({ queryKey: ['project'] })
      void client.invalidateQueries({ queryKey: ['today'] })
      void client.invalidateQueries({ queryKey: ['outcomes'] })
      void client.invalidateQueries({ queryKey: ['activity'] })
    },
  })
}

/** The source is read again right after a write, so look twice instead of waiting for the poll. */
function followAction(client: QueryClient): void {
  const refresh = () =>
    void client.invalidateQueries({
      predicate: ({ queryKey: [name] }) => name !== 'settings' && name !== 'bot-chat' && name !== 'question' && name !== 'content',
    })
  setTimeout(refresh, 2_500)
  setTimeout(refresh, 8_000)
  // An agent has usually said something by then.
  setTimeout(() => void client.invalidateQueries({ queryKey: ['content'] }), 8_000)
}

export type ItemActionVariables = { id: string; action: string; text?: string; requestId: string }

export function useItemAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: ItemActionVariables) =>
      api<{ reply: string | null }>(`/api/items/${encodeURIComponent(id)}/actions`, { method: 'POST', body }),
    onSuccess: () => followAction(client),
  })
}

export type ChatEntry = {
  requestId: string
  text: string
  at: number
  status: 'sending' | 'sent' | 'failed'
  error?: unknown
}
const chatKey = (id: string) => ['chat', id] as const

/** What was sent from this page. It lives in memory, never in the database. */
export function useChat(id: string): ChatEntry[] {
  return useQuery<ChatEntry[]>({ queryKey: chatKey(id), queryFn: skipToken }).data ?? []
}

/** The callbacks belong to the hook, so an answer still arrives after the owner looks elsewhere. */
export function useChatSend(id: string) {
  const client = useQueryClient()
  const change = (requestId: string, next: Partial<ChatEntry>) =>
    client.setQueryData<ChatEntry[]>(chatKey(id), (all = []) =>
      all.map((entry) => (entry.requestId === requestId ? { ...entry, ...next } : entry)),
    )
  return useMutation({
    mutationFn: ({ id: item, ...body }: ItemActionVariables & { text: string }) =>
      api<{ reply: string | null }>(`/api/items/${encodeURIComponent(item)}/actions`, { method: 'POST', body }),
    onMutate: ({ text, requestId }) => {
      client.setQueryData<ChatEntry[]>(chatKey(id), (all = []) => [
        ...all.filter((entry) => entry.requestId !== requestId),
        { requestId, text, at: Date.now(), status: 'sending' },
      ])
    },
    onSuccess: (_, { requestId }) => {
      change(requestId, { status: 'sent' })
      followAction(client)
    },
    onError: (error, { requestId }) => change(requestId, { status: 'failed', error }),
  })
}

/** The task text or the conversation, read live each time the item opens. */
export function useContent(id: string, version: number, { enabled = true, live = false } = {}) {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: ['content', id, version],
    queryFn: ({ signal }) =>
      api<{ content: ContentDto | null }>(`/api/items/${encodeURIComponent(id)}/content`, { signal }),
    enabled: enabled && !expired,
    // Only the open thread is followed, and only while its agent works.
    refetchInterval: live ? 30_000 : false,
    staleTime: 60_000,
    gcTime: 60_000,
    placeholderData: (previous, query) => (query?.queryKey[1] === id ? previous : undefined),
  })
}

/** Read live each time the item opens. The text never reaches Qamra's database. */
export function useQuestion(id: string) {
  const expired = useSessionExpired()
  return useQuery({
    queryKey: ['question', id],
    queryFn: ({ signal }) =>
      api<{ question: QuestionDto | null }>(`/api/items/${encodeURIComponent(id)}/question`, { signal }),
    enabled: !expired,
    staleTime: 0,
    gcTime: 0,
  })
}

export type AnswerVariables = {
  id: string
  requestId: string
  answers: Record<string, string | string[]>
}

export function useAnswer() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: AnswerVariables) =>
      api<unknown>(`/api/items/${encodeURIComponent(id)}/answer`, { method: 'POST', body }),
    onSuccess: () => followAction(client),
  })
}

export function useCreate() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateDto) => api<unknown>('/api/create', { method: 'POST', body }),
    onSuccess: () => followAction(client),
  })
}

export function useRefreshConnection() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<RefreshConnectionDto>(
        `/api/connections/${encodeURIComponent(id)}/refresh`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['connections'] })
      void client.invalidateQueries({ queryKey: ['overview'] })
      void client.invalidateQueries({ queryKey: ['today'] })
    },
  })
}

export function useConnect() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<ConnectDto>(`/api/connections/${encodeURIComponent(id)}/connect`, {
        method: 'POST',
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['connections'] })
      void client.invalidateQueries({ queryKey: ['overview'] })
    },
  })
}

function invalidateDashboardData(client: QueryClient): void {
  void client.invalidateQueries({
    predicate: (query) => query.queryKey[0] !== 'revision',
  })
}

export function useDisconnect() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<unknown>(`/api/connections/${encodeURIComponent(id)}/disconnect`, {
        method: 'POST',
      }),
    onSuccess: () => invalidateDashboardData(client),
  })
}

export function usePurge() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<PurgeDto>(`/api/connections/${encodeURIComponent(id)}/cache`, {
        method: 'DELETE',
      }),
    onSuccess: () => invalidateDashboardData(client),
  })
}

export type UpdateSettingsVariables = Partial<Omit<SettingsDto, 'revision'>> & {
  revision: number
}

export function applyThemePreference(theme: SettingsDto['theme']): void {
  if (typeof document === 'undefined') return
  let resolved = theme
  if (theme === 'system') {
    resolved =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
  }
  document.documentElement.setAttribute('data-theme', resolved)
  const themeColor = document.querySelector('meta[name="theme-color"]')
  if (themeColor) themeColor.setAttribute('content', resolved === 'dark' ? '#0e0f11' : '#fbfbfc')
  try {
    window.localStorage.setItem('qamra-theme', theme)
  } catch {
    // Storage may be unavailable; the active page still uses the new theme.
  }
}

export function useUpdateSettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (variables: UpdateSettingsVariables) =>
      api<SettingsDto>('/api/settings', { method: 'PATCH', body: variables }),
    onSuccess: (data, variables) => {
      client.setQueryData(queryKeys.settings, data)
      if (variables.theme !== undefined) applyThemePreference(data.theme)
      if (variables.titlePolicy !== undefined) {
        void client.invalidateQueries({ queryKey: ['items'] })
        void client.invalidateQueries({ queryKey: ['item'] })
        void client.invalidateQueries({ queryKey: ['overview'] })
        void client.invalidateQueries({ queryKey: ['today'] })
        void client.invalidateQueries({ queryKey: ['projects'] })
        void client.invalidateQueries({ queryKey: ['project'] })
        void client.invalidateQueries({ queryKey: ['outcomes'] })
        void client.invalidateQueries({ queryKey: ['activity'] })
      }
      if (variables.ownerZone !== undefined || variables.planningZone !== undefined) {
        void client.invalidateQueries({ queryKey: ['native', 'analytics'] })
        void client.invalidateQueries({ queryKey: ['overview'] })
        void client.invalidateQueries({ queryKey: ['today'] })
        void client.invalidateQueries({ queryKey: ['activity'] })
      }
    },
  })
}

/** Freshness is judged by the server, so data is read again even if nothing changed. */
const REVIEW_MS = 90_000
let lastSeenRevision: number | null = null
let lastReviewAt = Date.now()

/** Returns false while Qamra itself cannot be reached. */
export function useRevisionSync(): boolean {
  const expired = useSessionExpired()
  const revision = useQuery({
    queryKey: queryKeys.revision,
    queryFn: ({ signal }) => api<RevisionDto>('/api/revision', { signal }),
    enabled: !expired,
    staleTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  })
  const revisionValue = revision.data?.revision
  const checkedAt = revision.dataUpdatedAt
  useEffect(() => {
    if (revisionValue === undefined) return
    const changed = lastSeenRevision !== null && lastSeenRevision !== revisionValue
    if (changed || checkedAt - lastReviewAt > REVIEW_MS) {
      lastReviewAt = checkedAt
      // Live reads go to the source, so the poll must not repeat them.
      void queryClient.invalidateQueries({
        predicate: ({ queryKey: [name] }) => name !== 'revision' && name !== 'chats' && name !== 'content' && name !== 'question',
      })
    }
    lastSeenRevision = revisionValue
  }, [revisionValue, checkedAt])
  // Foreground resume: refetch immediately and recover any paused chat streams.
  useEffect(() => {
    if (expired) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      void queryClient.invalidateQueries({ queryKey: queryKeys.revision })
      void queryClient.invalidateQueries({
        predicate: ({ queryKey: [name] }) =>
          name !== 'revision' && name !== 'content' && name !== 'question',
        refetchType: 'active',
      })
      resumeActiveChats()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [expired])
  return !revision.isError
}

export function usePushConfig() {
  return useQuery({
    queryKey: queryKeys.push,
    queryFn: ({ signal }) => api<PushConfigDto>('/api/push', { signal }),
  })
}

export function useSubscribePush() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { endpoint: string; keys: { p256dh: string; auth: string }; label?: string }) =>
      api<{ subscription: PushSubscriptionDto }>('/api/push/subscriptions', { method: 'POST', body }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.push })
    },
  })
}

export function useUnsubscribePush() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (endpoint: string) =>
      api<{ ok: true }>('/api/push/unsubscribe', { method: 'POST', body: { endpoint } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.push })
    },
  })
}

export function useRemovePushSubscription() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(`/api/push/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.push })
    },
  })
}

export function useTestPush() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (subscriptionId?: string) =>
      api<PushTestResultDto>('/api/push/test', {
        method: 'POST',
        body: subscriptionId ? { subscriptionId } : {},
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.push })
    },
  })
}
