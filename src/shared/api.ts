import type {
  DeliveryState,
  Evidence,
  Extent,
  Freshness,
  IdentityType,
  ItemKind,
  ItemState,
  PlanBlock,
  Provider,
  Reason,
} from '../domain/types'

/** All instants are UTC epoch milliseconds. Plan days are YYYY-MM-DD. */

export type ItemDto = {
  id: string
  source: Provider
  kind: ItemKind
  projectId: string | null
  projectName: string | null
  /** Source title if the owner allows titles, otherwise a stable alias. */
  title: string
  titleIsAlias: boolean
  state: ItemState
  /** Exact status string reported by the source. */
  nativeState: string
  delivery: DeliveryState | null
  /** Ordered by priority. Empty when nothing needs the owner. */
  reasons: Reason[]
  evidence: Evidence
  dueDate: string | null
  parentId: string | null
  childCount: number
  pinned: boolean
  /** The bot that owns a job or incident. */
  botName: string | null
  /** 'stale' active rows must be shown as last known. */
  freshness: Freshness
  observedAt: number
  sourceUpdatedAt: number | null
  completedAt: number | null
  /** When Qamra first saw the current run. Sources do not report its start. */
  runningSince: number | null
  attentionSince: number | null
  openUrl: string | null
  retired: boolean
}

export type CoverageDto = {
  connectionId: Provider
  scopeId: string
  /** Human description of exactly what the scope covers. */
  label: string
  freshness: Freshness
  extent: Extent
  lastSuccessAt: number | null
  /** Server observation time, including failed attempts; older cached responses may omit it. */
  observedAt?: number
  errorCode: string | null
}

export type CountDto = {
  value: number
  /** False means at least one contributing scope is stale or partial. */
  exact: boolean
  units: Partial<Record<ItemKind, number>>
}

export type TimerDto = {
  itemId: string | null
  title: string | null
  startedAt: number | null
  observedAt: number
  freshness: Freshness
  trackedSeconds: number | null
} | null

export type ListDto<T> = {
  revision: number
  data: T[]
  coverage: CoverageDto[]
  nextCursor: string | null
}

/** Which thread started which. `starters` holds the ones the list itself leaves out, also when they ended. */
export type FamilyDto = { parentOf: Record<string, string>; starters: ItemDto[] }
export type ItemsDto = ListDto<ItemDto> & { family?: FamilyDto }

export type PlanRowDto = { block: PlanBlock; position: number; item: ItemDto }
export type TodayDto = {
  revision: number
  date: string
  planningZone: string
  ownerZone: string
  selections: PlanRowDto[]
  suggestions: ItemDto[]
  timer: TimerDto
  coverage: CoverageDto[]
  /** False when no plan has ever been observed for this date. */
  observed: boolean
}

export type OverviewDto = {
  revision: number
  now: number
  date: string
  ownerZone: string
  attention: { count: CountDto; items: ItemDto[] }
  running: { count: CountDto; items: ItemDto[] }
  /** observed is false when no plan has been seen for today. */
  today: { count: CountDto; items: PlanRowDto[]; observed: boolean }
  timer: TimerDto
  connections: ConnectionDto[]
  coverage: CoverageDto[]
}

export type ConnectionState = 'disconnected' | 'connected' | 'expired' | 'revoked'
export type ConnectionDto = {
  id: Provider
  label: string
  state: ConnectionState
  /** False when the deployment has no endpoint for this source yet. */
  configured: boolean
  /** 'oauth' opens a consent page; 'private' connects over the private binding. */
  method: 'oauth' | 'private'
  freshness: Freshness
  lastSuccessAt: number | null
  nextAttemptAt: number | null
  consecutiveFailures: number
  errorCode: string | null
  expiresAt: number | null
  contractCheckedAt: number | null
  cachedItems: number
  capabilities: { name: string; label: string; status: 'ok' | 'missing' | 'incompatible' | 'unchecked' }[]
  coverage: CoverageDto[]
  /** Known limits of this source, in plain words. */
  limits: string[]
}

export type ProjectDto = {
  id: string
  name: string
  archived: boolean
  sortOrder: number
  revision: number
  units: Partial<Record<ItemKind, number>>
  attention: number
  running: number
}
export type ProjectsDto = {
  revision: number
  data: ProjectDto[]
  /** False means every number here is a lower bound. */
  exact: boolean
  unmapped: { units: Partial<Record<ItemKind, number>>; attention: number; running: number }
  coverage: CoverageDto[]
}
export type ProjectDetailDto = {
  revision: number
  project: ProjectDto
  exact: boolean
  attention: ItemDto[]
  running: ItemDto[]
  today: PlanRowDto[]
  outcomes: OutcomeDto[]
  coverage: CoverageDto[]
}

export type OutcomeDto = {
  id: string
  itemId: string
  source: Provider
  kind: ItemKind
  title: string
  projectId: string | null
  projectName: string | null
  state: ItemState
  delivery: DeliveryState | null
  completedAt: number | null
  observedAt: number
}

export type EventDto = {
  seq: number
  itemId: string
  source: Provider
  kind: ItemKind
  title: string
  projectId: string | null
  projectName: string | null
  before: { state: ItemState; delivery: DeliveryState | null; reasons: Reason[] } | null
  after: { state: ItemState; delivery: DeliveryState | null; reasons: Reason[] }
  occurredAt: number | null
  observedAt: number
}
export type ActivityDto = ListDto<EventDto> & {
  /** Feed key: 'all' or 'project:<id>'. */
  feed: string
  readSeq: number
  unread: number
}

export type ProjectLinkDto = {
  id: string
  connectionId: Provider
  type: Exclude<IdentityType, 'item'>
  label: string
  labelIsAlias: boolean
  projectId: string | null
  /** Project whose name matches. A suggestion only; the owner confirms. */
  suggestedProjectId: string | null
  revision: number
}

export type SettingsDto = {
  ownerZone: string
  planningZone: string
  theme: 'system' | 'light' | 'dark'
  titlePolicy: 'alias' | 'titles'
  quietHoursStart: number | null
  quietHoursEnd: number | null
  revision: number
}

export type PushSubscriptionDto = {
  id: string
  endpoint: string
  label: string
  createdAt: number
  updatedAt: number
  lastSentAt: number | null
  lastError: string | null
}

export type PushConfigDto = {
  configured: boolean
  publicKey: string | null
  subscriptions: PushSubscriptionDto[]
}

export type PushTestResultDto = {
  sent: number
  failed: number
  removed: number
}

export type ErrorDto = {
  error: { code: string; message: string; requestId: string; retryAt?: number }
}

export type ActionDto = {
  id: string
  label: string
  /** Asked before the action runs. */
  confirm?: string
  /** The action needs text from the owner. */
  input?: { label: string; maxLength: number }
}
export type ItemActionsDto = {
  /** What the source lets the owner do now, most likely first. */
  actions: ActionDto[]
  /** The thread waits on a question that can be answered here. */
  asksQuestion: boolean
  /** Something fits this item, but the stored access does not allow it. */
  needsAccess: boolean
}
export type QuestionDto = {
  requestId: string
  questions: {
    id: string
    header: string
    question: string
    options: { label: string; description: string; value?: string | undefined }[]
    multiSelect?: boolean | undefined
    allowCustomAnswer?: boolean | undefined
    required?: boolean | undefined
  }[]
}
/** Read live from the source when an item opens, and never stored. */
export type ContentDto = {
  facts: { label: string; value: string }[]
  /** Oldest first. */
  messages: { from: string; text: string; at: number | null; cut: boolean }[]
  /** Opens the item in the source's web app. */
  link: string | null
}
/** What a bot did between two messages. Only a running step has a detail and a state. */
export type ChatStep =
  | { kind: 'note'; text: string }
  | { kind: 'step'; tool: string; id?: string; detail?: string; state?: 'running' | 'done' | 'failed' }
export type ChatMessage = {
  id: string
  mine: boolean
  text: string
  at: number
  cut: boolean
  steps: ChatStep[]
  /** The scheduled job that reported this. */
  job: string | null
  /** Work without a final answer yet. */
  open?: boolean
  /** How many images belong to it. They are read one by one, see the image route. */
  images?: number
  /** Names of the files that were sent with it. */
  files?: string[]
}
export type ChatSummary = {
  id: string
  title: string | null
  at: number
  /** The chat this bot has in every Hermes app. */
  main: boolean
  /** Whether Qamra can write in it. */
  open: boolean
  pinned: boolean
  archived: boolean
  /** How often a person wrote in it. */
  asked: number
  /** When the bot last said something in it. */
  spoke: number
}
/** What is new in the bots' chats. Chats go by ID, and the main chat has the empty name. */
export type ChatsDto = {
  /** Where a chat without a position of its own counts from. */
  since: number
  data: { id: string; spoke: Record<string, number>; seen: Record<string, number> }[]
}
export type ChatAsk = {
  kind: 'approval' | 'clarify'
  promptId: string
  generation: number
  text: string
  command: string
  choices: string[]
}
/** An answer while the bot works on it, wherever the question came from. */
export type LiveTurn = {
  submission: string | null
  text: string
  /** Names of the files that came with the question. */
  files: string[]
  at: number
  generation: number
  parts: ChatStep[]
  reply: string
  ask: ChatAsk | null
}
/** Messages that Hermes keeps until the bot is free, in their order. */
export type ChatQueue = {
  /** Someone stopped the bot and nothing goes on until it is resumed. */
  held: boolean
  items: {
    id: string
    submission: string
    text: string
    files: string[]
    /** It can join the running answer instead of waiting for its end. */
    canJoin: boolean
    joining: boolean
  }[]
}
export type TurnEnd = { status: 'done' | 'stopped' | 'failed'; error: string; at: number }
/** One open conversation as Server-Sent Events, read live from Hermes and never stored. */
export type ChatEvent =
  | {
      /** Everything, always first. */
      type: 'page'
      /** Null until the first message. */
      conversation: string | null
      open: boolean
      conversations: ChatSummary[]
      /** Oldest first. */
      messages: ChatMessage[]
      more: boolean
      /** Older job reports load on their own, so they never push the conversation out. */
      moreReports: boolean
      turn: LiveTurn | null
      queue: ChatQueue
      ended?: TurnEnd
    }
  /** New or changed messages. `turn` is present only when it changes with them. */
  | { type: 'add'; messages: ChatMessage[]; conversations: ChatSummary[]; turn?: LiveTurn | null; ended?: TurnEnd }
  | { type: 'turn'; turn: LiveTurn }
  | { type: 'queue'; queue: ChatQueue }
  | { type: 'text'; text: string }
  | { type: 'work'; parts: ChatStep[]; reply: string; ask: ChatAsk | null }
export type OlderMessagesDto = { messages: ChatMessage[]; more: boolean }
/** A message or job report that holds the words. The main chat has the empty name. */
export type ChatHit = {
  conversation: string
  id: string
  at: number
  mine: boolean
  job: string | null
  before: string
  match: string
  after: string
}
export type ChatFileDto = { id: string; name: string; image: boolean }
export type ChatChange = { title: string } | { pinned: boolean } | { archived: boolean }
export type ChatSentDto = { conversation: string; submission: string }
/** An approval is answered with `once` or `deny`. */
export type ChatAnswerDto = Pick<ChatAsk, 'kind' | 'promptId' | 'generation'> & { answer: string }
export type CreateDto = {
  kind: 'task' | 'thread'
  /** Project link ID. It names the project at the source. */
  linkId: string
  text: string
  dueDate?: string | null | undefined
  requestId: string
}

/**
 * Routes
 * GET    /api/revision                     { revision }
 * GET    /api/overview                     OverviewDto
 * GET    /api/items?view=&project=&source=&kind=&state=&cursor=&limit=   ListDto<ItemDto>
 *          view: attention | running | pinned | all.  project: id | 'unmapped'
 * GET    /api/items/:id                    { item: ItemDto; children: ItemDto[]; parent: ItemDto | null; projectOverride: boolean; history: EventDto[] }
 * PUT    /api/items/:id/project            { projectId: string | null, inherit?: boolean }
 * POST   /api/items/:id/actions            { action, text?, requestId } -> { reply: string | null }
 * GET    /api/items/:id/question           { question: QuestionDto | null }   read live from T3 Code
 * GET    /api/items/:id/content            { content: ContentDto | null }   read live from the source
 * POST   /api/items/:id/answer             { requestId, answers }
 * GET    /api/items/:id/chat/live?conversation=   text/event-stream of ChatEvent (bots only)
 * GET    /api/items/:id/chat?conversation=&before=&since=   OlderMessagesDto, with since all from then on
 * GET    /api/items/:id/chat?reports=1&before=&since=       OlderMessagesDto of job reports
 * GET    /api/items/:id/chat/search?q=     { hits: ChatHit[] }
 * GET    /api/items/:id/chat/image?conversation=&message=&n=   the image itself
 * POST   /api/items/:id/chat/files?name=   the bytes of one file, at most 8 MB -> 201 ChatFileDto
 * PUT    /api/items/:id/chat/seen          { conversation, at }
 * GET    /api/chats                        ChatsDto
 * POST   /api/items/:id/chat               { conversation, text, files: id[], requestId } -> 202 ChatSentDto
 * POST   /api/items/:id/chat/queue         { conversation, action: remove | join | resume, id? }
 * POST   /api/items/:id/chat/manage        { conversation } & ChatChange
 * POST   /api/items/:id/chat/stop          { conversation, generation }
 * POST   /api/items/:id/chat/respond       { conversation } & ChatAnswerDto
 *          an empty conversation is the main chat
 * POST   /api/create                       CreateDto
 * GET    /api/today?date=YYYY-MM-DD        TodayDto
 * GET    /api/projects                     ProjectsDto
 * GET    /api/projects/:id                 ProjectDetailDto
 * POST   /api/projects                     { name } -> ProjectDto
 * PUT    /api/projects/:id                 { name?, sortOrder?, archived?, revision } -> ProjectDto
 * GET    /api/project-links                { data: ProjectLinkDto[] }
 * PUT    /api/project-links/:id            { projectId: string | null, revision } -> ProjectLinkDto
 * GET    /api/outcomes?project=&source=&state=&delivery=&date=&cursor=&limit=  ListDto<OutcomeDto>
 * GET    /api/activity?project=&cursor=&limit=   ActivityDto
 * PUT    /api/read-position                { feed, seq }
 * PUT    /api/pins/:id   DELETE /api/pins/:id     (item id)
 * GET    /api/connections                  { data: ConnectionDto[] }
 * POST   /api/connections/:id/connect      { authorizeUrl: string | null }
 * POST   /api/connections/:id/refresh      202 { nextEligibleAt }
 * POST   /api/connections/:id/disconnect
 * DELETE /api/connections/:id/cache        { remaining: number, backupNote: string }
 * GET    /api/settings   PATCH /api/settings   { ...changed, revision } -> SettingsDto
 * Every write sends the header  X-Qamra-Request: 1
 */
export type ItemDetailDto = ItemActionsDto & {
  item: ItemDto
  parent: ItemDto | null
  children: ItemDto[]
  projectOverride: boolean
  history: EventDto[]
}

// ------------------------------------------------------------- Google Calendar

export type CalendarAccountDto = {
  configured: boolean
  state: 'disconnected' | 'connected' | 'expired'
  calendars: { id: string; name: string; shown: boolean }[]
  /** Where tasks with a day are written. Null keeps tasks out of Google. */
  taskCalendarId: string | null
  taskCount: number
  lastSuccessAt: number | null
  errorCode: string | null
}
export type CalendarEventDto = {
  /** An event id is unique only within its calendar. */
  calendarId: string
  id: string
  /** Null while titles are turned off in Settings. */
  title: string | null
  allDay: boolean
  startsAt: number | null
  endsAt: number | null
  firstDate: string
  lastDate: string
  url: string | null
  taskId: string | null
}
/** The private link that Google reads. url is null while the link is off, or when its stored copy cannot be read. */
export type CalendarFeedDto = { on: boolean; url: string | null }
export type CalendarEventsDto = { zone: string; state: CalendarAccountDto['state']; data: CalendarEventDto[] }
