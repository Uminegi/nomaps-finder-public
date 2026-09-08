import React from 'react';

export const metadata = {
  title: 'NoMaps Finder - Admin Console',
  description: 'Management console for NoMaps Finder',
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

