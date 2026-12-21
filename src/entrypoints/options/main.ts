import { mount } from 'svelte';
import { installTheme } from '@/ui/theme';
import App from './App.svelte';

installTheme();
const target = document.getElementById('app');
if (target === null) {
  throw new Error('Missing #app');
}

mount(App, { target });
