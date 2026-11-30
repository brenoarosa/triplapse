import type { Metadata } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from 'next/font/google';
import { ThemeProvider } from '@/components/common/ThemeProvider';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-space-grotesk',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Triplapse — Animated 3D Map Trip Video Creator',
  description:
    'Turn trip photos and custom map itineraries into shareable 3D map animation videos with photo collage popups — rendered 100% locally in your browser.',
};

const SCHEME_INIT_SCRIPT = `
(function() {
  try {
    var valid = ['nordic-studio','warm-atlas','sage-trail','mediterranean','obsidian-gold','deep-fjord','forest-night','twilight-plum','midnight-rose'];
    var lightSet = { 'warm-atlas': 1, 'nordic-studio': 1, 'sage-trail': 1, 'mediterranean': 1 };
    var params = new URLSearchParams(window.location.search);
    var q = params.get('scheme');
    var stored = window.localStorage.getItem('triplapse.colorScheme');
    var scheme = (q && valid.indexOf(q) >= 0) ? q : ((stored && valid.indexOf(stored) >= 0) ? stored : 'nordic-studio');
    var root = document.documentElement;
    root.dataset.scheme = scheme;
    root.classList.toggle('dark', !lightSet[scheme]);
    root.classList.toggle('light', !!lightSet[scheme]);
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-scheme="nordic-studio"
      suppressHydrationWarning
      className={`${plusJakarta.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable} light`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: SCHEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-page text-ink antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
