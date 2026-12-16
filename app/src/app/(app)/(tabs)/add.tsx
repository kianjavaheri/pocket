import { Redirect } from 'expo-router';

/** Route behind the native tab bar's "+" tab. The tab never navigates (it opens the file picker). */
export default function Add() {
  return <Redirect href="/" />;
}
