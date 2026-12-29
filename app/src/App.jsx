import { lazy, Suspense } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider, Loading } from './components/ui';
import Shell from './components/Shell';
import Login from './pages/Login';
import Account from './pages/Account';
import PplHome from './pages/ppl/Home';
import Status from './pages/ppl/Status';
import RutaList from './pages/field/RutaList';
import Updating from './pages/field/Updating';
import Transportasi from './pages/field/Transportasi';
import Capture from './pages/field/Capture';
import SuratTugas from './pages/field/SuratTugas';
import Kendaraan from './pages/field/Kendaraan';
import { reloadOnceForChunk } from './lib/version';

// A page's code file can vanish when a new version is deployed while the app is open:
// reload once to get the new version instead of crashing.
const lazyRetry = (load) => lazy(() => load().catch(reloadOnceForChunk));
const Materi = lazyRetry(() => import('./pages/Materi'));
const Fase = lazyRetry(() => import('./pages/admin/Fase'));

// Loaded only when needed, so a public visitor never downloads the authed app.
const NksDetail = lazyRetry(() => import('./pages/NksDetail'));
const PmlHome = lazyRetry(() => import('./pages/pml/Home'));
const PmlUsulan = lazyRetry(() => import('./pages/pml/Usulan'));
const RutaDocs = lazyRetry(() => import('./pages/pml/RutaDocs'));
const Dashboard = lazyRetry(() => import('./pages/admin/Dashboard'));
const Review = lazyRetry(() => import('./pages/admin/Review'));
const Rekap = lazyRetry(() => import('./pages/admin/Rekap'));
const Samples = lazyRetry(() => import('./pages/admin/Samples'));
const Users = lazyRetry(() => import('./pages/admin/Users'));
const SuratNomor = lazyRetry(() => import('./pages/admin/SuratNomor'));
const UsulanMasuk = lazyRetry(() => import('./pages/admin/UsulanMasuk'));
const Master = lazyRetry(() => import('./pages/admin/Master'));
const Katalog = lazyRetry(() => import('./pages/public/Katalog'));
const AdminRekapBL = lazyRetry(() => import('./pages/admin/RekapBL'));
const PmlRekapBL = lazyRetry(() => import('./pages/pml/RekapBL'));
const Penerimaan = lazyRetry(() => import('./pages/office/Penerimaan'));
const Batching = lazyRetry(() => import('./pages/office/Batching'));
const Entri = lazyRetry(() => import('./pages/office/Entri'));
const Fasih = lazyRetry(() => import('./pages/admin/Fasih'));
const Honor = lazyRetry(() => import('./pages/admin/Honor'));
const HonorDetail = lazyRetry(() => import('./pages/admin/HonorDetail'));

const ROUTES = {
  ppl: (
    <>
      <Route path="/" element={<PplHome />} />
      <Route path="/updating" element={<Updating />} />
      <Route path="/pendataan" element={<RutaList kind="kunjungan" />} />
      <Route path="/transportasi" element={<Transportasi />} />
      <Route path="/pendataan/:id" element={<Capture kind="kunjungan" />} />
      <Route path="/status" element={<Status />} />
      <Route path="/surat-tugas" element={<SuratTugas />} />
      <Route path="/kendaraan" element={<Kendaraan />} />
      <Route path="/materi" element={<Materi />} />
    </>
  ),
  pml: (
    <>
      <Route path="/" element={<PmlHome />} />
      <Route path="/updating" element={<Updating />} />
      <Route path="/pengawasan" element={<RutaList kind="pengawasan" />} />
      <Route path="/transportasi" element={<Transportasi />} />
      <Route path="/pengawasan/:id" element={<Capture kind="pengawasan" />} />
      <Route path="/nks/:nks" element={<NksDetail />} />
      <Route path="/usulan" element={<PmlUsulan />} />
      <Route path="/bl" element={<RutaDocs kind="bl" />} />
      <Route path="/hr" element={<RutaDocs kind="hr" />} />
      <Route path="/rekap-bl" element={<PmlRekapBL />} />
      <Route path="/surat-tugas" element={<SuratTugas />} />
      <Route path="/kendaraan" element={<Kendaraan />} />
      <Route path="/materi" element={<Materi />} />
    </>
  ),
  admin: (
    <>
      <Route path="/" element={<Dashboard />} />
      <Route path="/nks/:nks" element={<NksDetail />} />
      <Route path="/verifikasi" element={<Review />} />
      <Route path="/rekap" element={<Rekap />} />
      <Route path="/sampel" element={<Samples />} />
      <Route path="/fase" element={<Fase />} />
      <Route path="/pengguna" element={<Users />} />
      <Route path="/surat-nomor" element={<SuratNomor />} />
      <Route path="/usulan-masuk" element={<UsulanMasuk />} />
      <Route path="/master" element={<Master />} />
      <Route path="/materi" element={<Materi />} />
      <Route path="/rekap-bl" element={<AdminRekapBL />} />
      <Route path="/penerimaan" element={<Penerimaan />} />
      <Route path="/batching" element={<Batching />} />
      <Route path="/entri" element={<Entri />} />
      <Route path="/fasih" element={<Fasih />} />
      <Route path="/honor" element={<Honor />} />
      <Route path="/honor/:id" element={<HonorDetail />} />
    </>
  ),
  pengolahan: (
    <>
      <Route path="/" element={<Navigate to="/entri" replace />} />
      <Route path="/entri" element={<Entri />} />
    </>
  ),
  korlap: (
    <>
      <Route path="/" element={<Dashboard />} />
      <Route path="/nks/:nks" element={<NksDetail />} />
      <Route path="/verifikasi" element={<Review />} />
      <Route path="/rekap" element={<Rekap />} />
      <Route path="/sampel" element={<Samples />} />
      <Route path="/fase" element={<Fase />} />
      <Route path="/pengguna" element={<Users />} />
      <Route path="/surat-nomor" element={<SuratNomor />} />
      <Route path="/usulan-masuk" element={<UsulanMasuk />} />
      <Route path="/master" element={<Master />} />
      <Route path="/rekap-bl" element={<AdminRekapBL />} />
      <Route path="/materi" element={<Materi />} />
    </>
  ),
};

function Gate() {
  const { session, profile, loading } = useAuth();
  if (loading) return <div className="boot"><div className="logo big">SPKRT</div><Loading /></div>;
  if (!session || !profile) return <Login />;
  return (
    <Shell>
      <Suspense fallback={<Loading />}>
        <Routes>
          {ROUTES[profile.role]}
          <Route path="/akun" element={<Account />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Shell>
  );
}

const pub = (el) => <Suspense fallback={<div className="boot"><div className="logo big">SPKRT</div><Loading /></div>}>{el}</Suspense>;

export default function App() {
  return (
    <HashRouter>
      <ToastProvider>
        <Routes>
          {/* Public — no login */}
          <Route path="/katalog" element={pub(<Katalog />)} />
          {/* Everything else is behind the login gate */}
          <Route path="/*" element={<AuthProvider><Gate /></AuthProvider>} />
        </Routes>
        <Analytics />
        <SpeedInsights />
      </ToastProvider>
    </HashRouter>
  );
}