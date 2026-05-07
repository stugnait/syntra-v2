import './globals.css';

export const metadata = {
  title: 'Syntra',
  description: 'CS2 demo review with structured stats, radar replay, FACEIT import and tactical analysis.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="uk" className="dark">
      <body>{children}</body>
    </html>
  );
}
