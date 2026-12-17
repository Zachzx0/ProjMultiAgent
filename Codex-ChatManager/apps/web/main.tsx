import { createRoot } from 'react-dom/client';
import { Manager } from './manager';
import './style.css';

const root = document.getElementById('root');

if (root) {
  createRoot(root).render(<Manager />);
}
