import { Component, createSignal } from 'solid-js';
import { WorkflowDashboard } from './components/WorkflowDashboard';
import { DicomViewer } from './components/DicomViewer';

const App: Component = () => {
  const [activeTab, setActiveTab] = createSignal<'dashboard' | 'viewer'>('dashboard');

  return (
    <div class="h-screen flex flex-col bg-slate-900">
      <nav class="flex items-center justify-between border-b border-slate-700 px-6 py-3">
        <div class="flex items-center gap-3">
          <div class="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center">
            <span class="text-white font-bold text-sm">M</span>
          </div>
          <div>
            <h1 class="text-lg font-bold text-white">医疗影像云平台</h1>
            <p class="text-xs text-slate-400">Medical Imaging Cloud Platform</p>
          </div>
        </div>

        <div class="flex gap-1">
          <button
            class={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab() === 'dashboard'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
            onClick={() => setActiveTab('dashboard')}
          >
            工作流看板
          </button>
          <button
            class={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab() === 'viewer'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
            onClick={() => setActiveTab('viewer')}
          >
            影像查看器
          </button>
        </div>

        <div class="flex items-center gap-3">
          <div class="h-8 w-8 rounded-full bg-slate-700 flex items-center justify-center">
            <span class="text-sm text-slate-300">医</span>
          </div>
          <span class="text-sm text-slate-300">医生用户</span>
        </div>
      </nav>

      <main class="flex-1 overflow-hidden">
        {activeTab() === 'dashboard' ? <WorkflowDashboard /> : <DicomViewer />}
      </main>
    </div>
  );
};

export default App;
