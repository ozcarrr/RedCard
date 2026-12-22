import { BrowserRouter, Route, Routes } from 'react-router';
import { AuthProvider } from './auth/AuthContext.tsx';
import { RequireAuth } from './auth/RequireAuth.tsx';
import { ChallengesProvider } from './challenges/ChallengesContext.tsx';
import { Layout } from './components/Layout.tsx';
import { ToastProvider } from './components/Toasts.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { ClubDetailPage } from './pages/ClubDetailPage.tsx';
import { ClubsPage } from './pages/ClubsPage.tsx';
import { FixturesPage } from './pages/FixturesPage.tsx';
import { LeaderboardPage } from './pages/LeaderboardPage.tsx';
import { PredictionsPage } from './pages/PredictionsPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { MySquadPage } from './pages/MySquadPage.tsx';
import { NoteDetailPage } from './pages/NoteDetailPage.tsx';
import { NotesPage } from './pages/NotesPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { OffersPage } from './pages/OffersPage.tsx';
import { PlayerDetailPage } from './pages/PlayerDetailPage.tsx';
import { PlayersPage } from './pages/PlayersPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { PublicSquadsPage } from './pages/PublicSquadsPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import { ScoreBoardPage } from './pages/ScoreBoardPage.tsx';
import { ScoutPage } from './pages/ScoutPage.tsx';
import { TransfersPage } from './pages/TransfersPage.tsx';

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ChallengesProvider>
            <Routes>
              {/* Layout renders the warning banner, so every route (including 404) shows it. */}
              <Route element={<Layout />}>
                <Route index element={<HomePage />} />
                <Route path="login" element={<LoginPage />} />
                <Route path="register" element={<RegisterPage />} />
                <Route path="players" element={<PlayersPage />} />
                <Route path="players/:id" element={<PlayerDetailPage />} />
                <Route path="clubs" element={<ClubsPage />} />
                <Route path="clubs/:id" element={<ClubDetailPage />} />
                <Route path="squads" element={<PublicSquadsPage />} />
                <Route path="fixtures" element={<FixturesPage />} />
                <Route path="leaderboard" element={<LeaderboardPage />} />
                <Route
                  path="predictions"
                  element={
                    <RequireAuth>
                      <PredictionsPage />
                    </RequireAuth>
                  }
                />
                <Route path="transfers" element={<TransfersPage />} />
                <Route path="score-board" element={<ScoreBoardPage />} />
                <Route
                  path="squad"
                  element={
                    <RequireAuth>
                      <MySquadPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="notes"
                  element={
                    <RequireAuth>
                      <NotesPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="notes/:id"
                  element={
                    <RequireAuth>
                      <NoteDetailPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="offers"
                  element={
                    <RequireAuth>
                      <OffersPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="scout"
                  element={
                    <RequireAuth>
                      <ScoutPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="profile"
                  element={
                    <RequireAuth>
                      <ProfilePage />
                    </RequireAuth>
                  }
                />
                {/* The nav only links here for admins; the API decides who may read the data. */}
                <Route
                  path="admin"
                  element={
                    <RequireAuth>
                      <AdminPage />
                    </RequireAuth>
                  }
                />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </ChallengesProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
