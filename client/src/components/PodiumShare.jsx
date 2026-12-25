import { Download, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { download } from '../lib/api.js';
import { useGameContext } from '../lib/format.js';
import { Button } from './ui.jsx';

const load = async () => new File([await download('/room/podium.png')], 'podio.png', { type: 'image/png' });

/** A imagem que vai por WhatsApp no fim, disponível para qualquer pessoa da sala. */
export function PodiumShare() {
  const { flash } = useGameContext();
  const [file, setFile] = useState(null);
  // Carrega antes do toque: o celular só abre o compartilhamento na hora do clique.
  useEffect(() => {
    let live = true;
    load().then((f) => live && setFile(f)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const canShare = Boolean(file && navigator.canShare?.({ files: [file] }));

  const save = (f) => {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(f), download: f.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };
  const share = async () => {
    try {
      if (canShare) await navigator.share({ files: [file] });
      else {
        const f = file ?? (await load());
        setFile(f);
        save(f);
      }
    } catch (err) {
      if (err.name === 'AbortError') return; // a pessoa fechou o compartilhamento
      flash({ id: Date.now(), title: err.status === undefined ? 'Não deu para compartilhar a imagem.' : err.message, text: 'O pódio continua aqui na tela.', tone: 'red' });
    }
  };
  return (
    <Button variant="quiet" onClick={share}>
      {canShare ? <Share2 className="size-4" aria-hidden /> : <Download className="size-4" aria-hidden />}
      {canShare ? 'Compartilhar imagem do pódio' : 'Baixar imagem do pódio'}
    </Button>
  );
}
