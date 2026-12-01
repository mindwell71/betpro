import { redirect } from 'next/navigation';
import { getPlayer } from '@/lib/auth';
import { ChatTabs } from '@/components/chat/chat-tabs';

export default async function ChatLayout({ children }: { children: React.ReactNode }) {
  if (!(await getPlayer())) redirect('/login?next=/chat');
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0">
      <ChatTabs />
      {children}
    </div>
  );
}
