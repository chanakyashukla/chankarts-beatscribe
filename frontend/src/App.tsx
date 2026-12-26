import type { ReactNode } from 'react';

import { AppShell } from './components/common/Layout';
import { useHashRoute, routeTo } from './router';
import { AboutPage } from './pages/AboutPage';
import { ExportPage } from './pages/ExportPage';
import { HomePage } from './pages/HomePage';
import { NewProjectPage } from './pages/NewProjectPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ScoreReviewPage } from './pages/ScoreReviewPage';
import { SeparationReviewPage } from './pages/SeparationReviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { TranscriptionPage } from './pages/TranscriptionPage';
import { WelcomePage } from './pages/WelcomePage';

export default function App() {
  const { route } = useHashRoute();

  // The welcome screen is the product's front door and stands alone: it carries
  // its own brand chrome and is not part of the application workspace.
  if (route.name === 'welcome') {
    return <WelcomePage />;
  }

  let page: ReactNode;
  switch (route.name) {
    case 'workspace':
      page = <HomePage />;
      break;
    case 'projects':
      page = <ProjectsPage />;
      break;
    case 'new':
      page = <NewProjectPage />;
      break;
    case 'separation':
      page = route.projectId ? (
        <SeparationReviewPage projectId={route.projectId} />
      ) : (
        <MissingProject />
      );
      break;
    case 'transcription':
      page = route.projectId ? (
        <TranscriptionPage projectId={route.projectId} />
      ) : (
        <MissingProject />
      );
      break;
    case 'score':
      page = route.projectId ? <ScoreReviewPage projectId={route.projectId} /> : <MissingProject />;
      break;
    case 'export':
      page = route.projectId ? <ExportPage projectId={route.projectId} /> : <MissingProject />;
      break;
    case 'settings':
      page = <SettingsPage />;
      break;
    case 'about':
      page = <AboutPage />;
      break;
    default:
      page = <NotFound />;
  }

  return <AppShell route={route}>{page}</AppShell>;
}

function MissingProject() {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        ♩
      </div>
      <h3>No project selected</h3>
      <p className="muted">This page needs a project id in the URL.</p>
      <a className="btn btn-primary" href={routeTo('projects')}>
        Choose a project
      </a>
    </div>
  );
}

function NotFound() {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        ♩
      </div>
      <h3>Page not found</h3>
      <p className="muted">That route does not exist in BeatScribe.</p>
      <a className="btn btn-primary" href={routeTo('workspace')}>
        Back to the workspace
      </a>
    </div>
  );
}
