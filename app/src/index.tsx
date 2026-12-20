import React from 'react';
import {createRoot} from 'react-dom/client';
import {WorkflowCard} from './WorkflowCard';
import {createFixture} from './fixture';
const fixture=createFixture();
const root=document.getElementById('qa');
if(!root)throw new Error('missing fixture root');
createRoot(root).render(<WorkflowCard fixture={fixture}/>);
