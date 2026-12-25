import { createContext, useContext } from 'react';
import type { useResource } from './useResource';
import type { fetchAccounts } from '../pages/SelectelPage';

type CloudResource = ReturnType<typeof useResource<Awaited<ReturnType<typeof fetchAccounts>>>>;
export const Cloud = createContext<CloudResource | null>(null);
export function useCloud() {
  const data = useContext(Cloud);
  if (!data) throw Error('Missing workspace');
  return data;
}
