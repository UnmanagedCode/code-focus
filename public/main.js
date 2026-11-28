import { mount } from './app.js';
import { createApi } from './lib/api.js';

mount(document.getElementById('app'), { api: createApi(), bridge: window.ccBridge }).start();
