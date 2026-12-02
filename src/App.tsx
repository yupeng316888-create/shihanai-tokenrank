import React, { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RankPage } from '@/pages/rank/RankPage';
import { MemberPage } from '@/pages/rank/MemberPage';
import { readRankIdentity } from '@/pages/rank/rank-identity';
import type { RankIdentity } from '@/pages/rank/RankDialogs';
import { CommunityPage, ComposePage, PostPage } from '@/pages/community/CommunityPages';

export const App: React.FC = () => {
  const [identity, setIdentity] = useState<RankIdentity | null>(() => readRankIdentity());

  return (
    <BrowserRouter basename="/tokenrank">
      <Routes>
        <Route path="/" element={<RankPage identity={identity} onIdentityChange={setIdentity} />} />
        <Route path="/member/:memberId" element={<MemberPage identity={identity} onIdentityChange={setIdentity} />} />
        <Route path="/posts" element={<CommunityPage identity={identity} onIdentityChange={setIdentity} />} />
        <Route path="/posts/new" element={<ComposePage identity={identity} onIdentityChange={setIdentity} />} />
        <Route path="/posts/:postId" element={<PostPage identity={identity} onIdentityChange={setIdentity} />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </BrowserRouter>
  );
};

export default App;
