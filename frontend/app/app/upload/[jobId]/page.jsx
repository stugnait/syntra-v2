import { redirect } from 'next/navigation';

export default async function UploadProcessingPage({ params }) {
  const { jobId } = await params;

  redirect(`/app/processing/${jobId}`);
}
