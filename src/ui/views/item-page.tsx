import { useParams } from '@tanstack/react-router'
import { ItemDetail } from './item'

export function ItemPage() {
  const { id = '' } = useParams({ strict: false }) as { id?: string }
  return <ItemDetail key={id} id={id} />
}
