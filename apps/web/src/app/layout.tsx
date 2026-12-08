import type { Metadata } from 'next';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import { headers } from 'next/headers';
import React from 'react';
import { AuthProvider } from '../lib/auth-context';
import './globals.css';

export const metadata: Metadata = {
  title: 'Chick City | Restaurant OS',
  description:
    'Multi-branch Restaurant ERP for Chick City: POS, KOT/KDS, GST billing, inventory, facility management, and Zomato/Swiggy integration.',
};

const THEME_INIT_SCRIPT = `(function(){try{var v=localStorage.getItem('color-scheme');var m=document.querySelector('meta[name="color-scheme"]');if(m&&(v==='light'||v==='dark')){m.content=v;}}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading request headers opts SSR into per-request CSP nonce generation
  const hdrs = await headers();
  const nonce = hdrs.get('x-nonce') ?? undefined;

  return (
    <html lang="en" data-csp-nonce={nonce ? 'active' : 'none'} suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
