import Link from 'next/link';
import InitializeForm from './InitializeForm';

export default function InitializeCmsPage() {
  return <main className="mx-auto max-w-2xl px-5 py-10"><Link href="/admin" className="text-purple-700 underline">Back to dashboard</Link><h1 className="mt-5 text-2xl font-bold">Initialize clean CMS</h1><p className="mt-3 text-slate-700">Add missing categories, navigation, homepage sections and store settings. Existing records are retained. No products or media are added.</p><InitializeForm /></main>;
}
