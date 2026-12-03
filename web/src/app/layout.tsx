import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'EnterpriseX ERP',
  description: 'Multi-tenant modular ERP for finance, procurement, inventory, and sales',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="bg-[#F6F7F9] text-[#14181F] font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
