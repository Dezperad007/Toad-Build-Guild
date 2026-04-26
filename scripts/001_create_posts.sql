-- Create posts table for the feed
CREATE TABLE IF NOT EXISTS posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fid BIGINT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  pfp_url TEXT,
  rank TEXT DEFAULT 'SPAWN',
  tag TEXT NOT NULL DEFAULT 'build',
  body TEXT NOT NULL,
  has_image BOOLEAN DEFAULT false,
  image_type TEXT,
  likes INTEGER DEFAULT 0,
  comments INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;

-- Allow anyone to read posts (public feed)
CREATE POLICY "Anyone can read posts" ON posts
  FOR SELECT USING (true);

-- Allow anyone to insert posts (for now - can add auth later)
CREATE POLICY "Anyone can insert posts" ON posts
  FOR INSERT WITH CHECK (true);

-- Allow anyone to update posts (for likes)
CREATE POLICY "Anyone can update posts" ON posts
  FOR UPDATE USING (true);

-- Create index for faster queries
CREATE INDEX IF NOT EXISTS posts_created_at_idx ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS posts_fid_idx ON posts(fid);
CREATE INDEX IF NOT EXISTS posts_tag_idx ON posts(tag);
