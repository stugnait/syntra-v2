import DemoProcessingView from '../../../components/DemoProcessingView';

export default async function ProcessingPage({ params }) {
  const { jobId } = await params;

  return <DemoProcessingView jobId={jobId} />;
}
