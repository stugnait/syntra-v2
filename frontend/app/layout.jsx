import './globals.css';

export const metadata = {
  title: 'CS2 Demo Analyzer',
  description: 'Upload CS2 demo, parse with Django/AWPy, view dashboard and radar.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="uk">
      <body>{children}</body>
    </html>
  );
}
