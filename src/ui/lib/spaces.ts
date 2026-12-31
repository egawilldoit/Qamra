export type Space = 'work' | 'money' | 'agents'

export type MoneySection = 'overview' | 'movements' | 'obligations' | 'budget' | 'close'
export type WorkListKind = 'inbox' | 'today' | 'upcoming' | 'anytime' | 'someday' | 'blocked' | 'done'

export const SPACE_LABEL: Record<Space, string> = {
  work: 'Work',
  money: 'Money',
  agents: 'Agents',
}

export const SPACE_HOME: Record<Space, string> = {
  work: '/',
  money: '/money',
  agents: '/agents',
}

export const SPACE_CREATE_LABEL: Record<Space, string> = {
  work: 'New task',
  money: 'Add expense',
  agents: 'New thread',
}

export function spaceForRoute(pathname: string, tab?: string): Space | null {
  if (pathname === '/money' || pathname.startsWith('/money/')) return 'money'
  if (pathname === '/analytics') return tab === 'money' ? 'money' : 'work'
  if (
    pathname === '/agents' ||
    pathname === '/needs-me' ||
    pathname === '/running' ||
    pathname === '/pinned' ||
    pathname === '/bots' ||
    pathname === '/completed' ||
    pathname.startsWith('/items/')
  ) {
    return 'agents'
  }
  if (
    pathname === '/' ||
    pathname === '/today' ||
    pathname === '/inbox' ||
    pathname === '/upcoming' ||
    pathname === '/anytime' ||
    pathname === '/someday' ||
    pathname === '/blocked' ||
    pathname === '/done' ||
    pathname === '/projects' ||
    pathname.startsWith('/projects/')
  ) {
    return 'work'
  }
  return null
}

const TITLES: Record<string, string> = {
  '/': 'Today',
  '/today': 'Today',
  '/inbox': 'Inbox',
  '/upcoming': 'Upcoming',
  '/anytime': 'Anytime',
  '/someday': 'Someday',
  '/blocked': 'Blocked',
  '/done': 'Done',
  '/completed': 'Completed',
  '/projects': 'Projects',
  '/money': 'Overview',
  '/analytics': 'Analytics',
  '/agents': 'Agents',
  '/needs-me': 'Needs me',
  '/running': 'Working',
  '/pinned': 'Pinned',
  '/bots': 'Bots',
  '/activity': 'Activity',
  '/settings': 'Settings',
  '/settings/connections': 'Connections',
  '/settings/projects': 'Manage projects',
}

const MONEY_SECTION_TITLES: Record<MoneySection, string> = {
  overview: 'Overview',
  movements: 'Spending',
  obligations: 'Bills',
  budget: 'Budget',
  close: 'Close month',
}

export function routeTitle(pathname: string, search?: { tab?: string; section?: string }): string {
  if (pathname === '/money' && search?.section && search.section in MONEY_SECTION_TITLES) {
    return MONEY_SECTION_TITLES[search.section as MoneySection]
  }
  if (pathname === '/analytics') {
    return search?.tab === 'money' ? 'Money analytics' : 'Work analytics'
  }
  if (pathname.startsWith('/projects/')) return 'Project'
  if (pathname.startsWith('/items/')) return 'Session'
  return TITLES[pathname] ?? 'Qamra'
}
