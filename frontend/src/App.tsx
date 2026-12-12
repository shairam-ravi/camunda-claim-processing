import { useEffect, useState } from 'react';
import { actingUser, api, type User } from './api';
import { NotificationBell } from './components/NotificationBell';
import { RequestsPage } from './components/RequestsPage';
import { TaskList } from './components/TaskList';
import { TaskPage } from './components/TaskPage';
import { UserSwitcher } from './components/UserSwitcher';
import { UsersProvider } from './users';

/** Hash routes: #/requests, #/tasks, #/all-tasks, #/task/<key>. */
function useRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash || '#/tasks');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/tasks');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [username, setUsername] = useState<string | null>(actingUser.get());
  const [loadError, setLoadError] = useState<string | null>(null);
  const route = useRoute();

  useEffect(() => {
    api.users()
      .then((list) => {
        setUsers(list);
        if (!list.some((u) => u.username === actingUser.get()) && list.length > 0) {
          actingUser.set(list[0].username);
          setUsername(list[0].username);
        }
      })
      .catch((e) => setLoadError(`Can't reach the backend: ${e.message}`));
  }, []);

  const me = users.find((u) => u.username === username);
  const switchTo = (name: string) => {
    actingUser.set(name);
    setUsername(name);
  };

  const taskMatch = /^#\/task\/(\d+)$/.exec(route);
  let page;
  if (!me) {
    page = <p>{loadError ?? 'Loading…'}</p>;
  } else if (taskMatch) {
    page = <TaskPage key={`${me.username}-${taskMatch[1]}`} taskKey={Number(taskMatch[1])} me={me} users={users} />;
  } else if (route === '#/requests') {
    page = <RequestsPage me={me} />;
  } else if (route === '#/all-tasks' && me.role === 'ADMIN') {
    page = <TaskList key={`all-${me.username}`} scope="all" title="All tasks" />;
  } else {
    page = <TaskList key={`mine-${me.username}`} scope="mine" title="My tasks" />;
  }

  const link = (href: string, label: string) => (
    <a href={href} className={route === href ? 'active' : undefined}>{label}</a>
  );

  return (
    <UsersProvider value={users}>
      <header>
        <strong>Claims</strong>
        <nav>
          {link('#/requests', 'Requests')}
          {link('#/tasks', 'My tasks')}
          {me?.role === 'ADMIN' && link('#/all-tasks', 'All tasks')}
        </nav>
        <span className="spacer" />
        {me && <NotificationBell key={me.username} username={me.username} />}
        <UserSwitcher users={users} value={username} onChange={switchTo} />
      </header>
      <main>{page}</main>
    </UsersProvider>
  );
}
