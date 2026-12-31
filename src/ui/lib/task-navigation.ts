import {useCallback} from 'react'
import {useNavigate,useRouter} from '@tanstack/react-router'
import {useQueryClient} from '@tanstack/react-query'
import {parseSearch,type Search} from './search'
import type {NativeTask} from '../components/native'

declare module '@tanstack/react-router' {
  interface HistoryState { qamraTaskDrawer?: boolean }
}

export function useOpenTask(){
  const navigate=useNavigate()
  const client=useQueryClient()
  return useCallback((task:NativeTask)=>{
    const key=['native','tasks','detail',task.id] as const
    if(!client.getQueryData(key))client.setQueryData(key,task)
    void navigate({to:'.',search:(previous:Search)=>parseSearch({...previous,task:task.id}),state:{qamraTaskDrawer:true},resetScroll:false})
  },[client,navigate])
}
export function useCloseTask(){
  const navigate=useNavigate(),router=useRouter()
  return useCallback(()=>{
    if(router.state.location.state.qamraTaskDrawer&&router.history.canGoBack())router.history.back()
    else void navigate({to:'.',search:(previous:Search)=>parseSearch({...previous,task:undefined}),replace:true,resetScroll:false})
  },[navigate,router])
}
