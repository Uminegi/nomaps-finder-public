import React from 'react';

export const metadata = {
  title: 'NoMaps Finder',
  description: 'NoMaps 2026 プログラム探索・推薦チャット',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}

