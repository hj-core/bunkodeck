import '@/schemas/zod';
import { mount } from 'svelte';
import '@/ui/theme.css';
import App from './App.svelte';

const target = document.getElementById('app');
if (target === null) {
  throw new Error('Missing #app');
}

mount(App, { target });
