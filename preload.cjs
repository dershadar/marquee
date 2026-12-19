const { contextBridge } = require('electron');
contextBridge.exposeInMainWorld('MQ_NATIVE', 'desktop');
