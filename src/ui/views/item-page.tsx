import { useParams } from '@tanstack/react-router'
import { ItemDetail } from './item'

export function ItemPage() {
  const { id = '' } = useParams({ strict: false }) as { id?: string }
  return (
    <div className="qamra-item-page flex min-h-[calc(100dvh_-_8rem)] flex-col bg-ground">
      <ItemDetail key={id} id={id} />
    </div>
  )
}
