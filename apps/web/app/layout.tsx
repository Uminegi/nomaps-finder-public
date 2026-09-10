import React from 'react';
import './globals.css';

export const metadata = {
  title: 'NoMaps Finder (非公式) — NoMaps 2026 プログラム探索',
  description: 'NoMaps 2026の公式プログラムを自然言語で探索できる非公式検索サービスです。',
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

